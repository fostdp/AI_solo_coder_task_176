const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

let serverProcess = null;
let testResults = {
  passed: 0,
  failed: 0,
  assertions: [],
  failures: []
};

function assert(condition, testName, expected, actual, detail = '') {
  const assertion = {
    name: testName,
    passed: condition,
    expected,
    actual,
    detail
  };
  
  if (condition) {
    testResults.passed++;
    console.log(`  ✓ ${testName}`);
  } else {
    testResults.failed++;
    testResults.failures.push(assertion);
    console.log(`  ✗ ${testName}`);
    console.log(`    期望: ${expected}`);
    console.log(`    实际: ${actual}`);
    if (detail) console.log(`    详情: ${detail}`);
  }
  
  testResults.assertions.push(assertion);
  return condition;
}

function makeRequest(method, path, data = null) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 8080,
      path: path,
      method: method,
      headers: {
        'Content-Type': 'application/json'
      }
    };

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => {
        try {
          resolve({ statusCode: res.statusCode, data: JSON.parse(body) });
        } catch (e) {
          resolve({ statusCode: res.statusCode, data: body });
        }
      });
    });

    req.on('error', reject);

    if (data) {
      req.write(JSON.stringify(data));
    }
    req.end();
  });
}

function waitForServer() {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const maxAttempts = 10;
    
    function check() {
      makeRequest('GET', '/api/health')
        .then(() => resolve())
        .catch(() => {
          attempts++;
          if (attempts >= maxAttempts) {
            reject(new Error('服务器启动超时'));
          } else {
            setTimeout(check, 500);
          }
        });
    }
    check();
  });
}

function startServer() {
  return new Promise((resolve, reject) => {
    serverProcess = spawn('node', ['server/index.js'], {
      cwd: path.join(__dirname, '..'),
      stdio: ['ignore', 'pipe', 'pipe']
    });

    serverProcess.stdout.on('data', (data) => {
      console.log('[SERVER]', data.toString().trim());
    });

    serverProcess.stderr.on('data', (data) => {
      console.error('[SERVER ERROR]', data.toString().trim());
    });

    waitForServer().then(resolve).catch(reject);
  });
}

function stopServer() {
  if (serverProcess) {
    serverProcess.kill('SIGTERM');
    serverProcess = null;
  }
}

async function testAerationEffect() {
  console.log('\n========================================');
  console.log('测试1: 曝气强度对TMP上升速率的影响');
  console.log('========================================\n');

  console.log('步骤1: 重置系统...');
  await makeRequest('POST', '/api/reset');
  await new Promise(r => setTimeout(r, 500));

  console.log('步骤2: 设置低曝气 (0.5 m³/h)...');
  await makeRequest('POST', '/api/parameters', { aerationIntensity: 0.5, flux: 30 });
  await makeRequest('POST', '/api/start');
  
  console.log('运行8秒后记录TMP...');
  await new Promise(r => setTimeout(r, 8000));
  const state1 = await makeRequest('GET', '/api/state');
  const tmp1 = state1.data.results?.transmembranePressure || 0;
  const cakeThickness1 = state1.data.results?.cakeThickness || 0;
  const netDepRate1 = state1.data.results?.netDepositionRate || 0;
  console.log(`  低曝气下 - TMP: ${tmp1.toFixed(4)} kPa, 滤饼厚度: ${(cakeThickness1 * 1e6).toFixed(2)} μm`);

  console.log('步骤3: 暂停并重置...');
  await makeRequest('POST', '/api/pause');
  await new Promise(r => setTimeout(r, 500));
  await makeRequest('POST', '/api/reset');
  await new Promise(r => setTimeout(r, 500));

  console.log('步骤4: 设置高曝气 (2.0 m³/h)...');
  await makeRequest('POST', '/api/parameters', { aerationIntensity: 2.0, flux: 30 });
  await makeRequest('POST', '/api/start');
  
  console.log('运行8秒后记录TMP...');
  await new Promise(r => setTimeout(r, 8000));
  const state2 = await makeRequest('GET', '/api/state');
  const tmp2 = state2.data.results?.transmembranePressure || 0;
  const cakeThickness2 = state2.data.results?.cakeThickness || 0;
  const netDepRate2 = state2.data.results?.netDepositionRate || 0;
  console.log(`  高曝气下 - TMP: ${tmp2.toFixed(4)} kPa, 滤饼厚度: ${(cakeThickness2 * 1e6).toFixed(2)} μm`);

  console.log('\n断言:');
  assert(
    netDepRate1 > netDepRate2,
    '高曝气下净沉积速率应低于低曝气',
    `netDepRate1(${netDepRate1.toExponential(2)}) > netDepRate2(${netDepRate2.toExponential(2)})`,
    `netDepRate1=${netDepRate1.toExponential(4)}, netDepRate2=${netDepRate2.toExponential(4)}`,
    '剪切力应减少颗粒沉积'
  );

  assert(
    tmp1 >= tmp2,
    '高曝气下TMP应低于或等于低曝气',
    `TMP_低(${tmp1.toFixed(4)}) >= TMP_高(${tmp2.toFixed(4)})`,
    `低曝气TMP=${tmp1.toFixed(4)} kPa, 高曝气TMP=${tmp2.toFixed(4)} kPa`,
    '曝气应降低污染速率'
  );

  assert(
    cakeThickness1 >= cakeThickness2,
    '高曝气下滤饼厚度应低于或等于低曝气',
    `厚度_低(${(cakeThickness1 * 1e6).toFixed(2)}) >= 厚度_高(${(cakeThickness2 * 1e6).toFixed(2)})`,
    `低曝气厚度=${(cakeThickness1 * 1e6).toFixed(2)} μm, 高曝气厚度=${(cakeThickness2 * 1e6).toFixed(2)} μm`,
    '剪切力应冲刷滤饼层'
  );

  const shearLow = state1.data.results?.shearStress || 0;
  const shearHigh = state2.data.results?.shearStress || 0;
  assert(
    shearHigh > shearLow,
    '高曝气剪切应力应大于低曝气',
    `shearHigh(${shearHigh.toFixed(4)}) > shearLow(${shearLow.toFixed(4)})`,
    `低曝气剪切力=${shearLow.toFixed(4)} Pa, 高曝气剪切力=${shearHigh.toFixed(4)} Pa`,
    '曝气强度应正比于剪切力'
  );

  await makeRequest('POST', '/api/pause');
}

async function testFluxEffect() {
  console.log('\n========================================');
  console.log('测试2: 通量对污染周期的影响');
  console.log('========================================\n');

  console.log('步骤1: 重置系统...');
  await makeRequest('POST', '/api/reset');
  await new Promise(r => setTimeout(r, 500));

  console.log('步骤2: 设置低通量 (20 LMH)...');
  await makeRequest('POST', '/api/parameters', { flux: 20, aerationIntensity: 5 });
  await makeRequest('POST', '/api/start');
  
  console.log('运行8秒后记录数据...');
  await new Promise(r => setTimeout(r, 8000));
  const state1 = await makeRequest('GET', '/api/state');
  const tmp1 = state1.data.results?.transmembranePressure || 0;
  const cake1 = state1.data.results?.cakeResistance || 0;
  const irr1 = state1.data.results?.irreversibleResistance || 0;
  console.log(`  低通量下 - TMP: ${tmp1.toFixed(4)} kPa, 滤饼阻力: ${(cake1 / 1e12).toFixed(4)} ×10¹² m⁻¹`);

  console.log('步骤3: 暂停并重置...');
  await makeRequest('POST', '/api/pause');
  await new Promise(r => setTimeout(r, 500));
  await makeRequest('POST', '/api/reset');
  await new Promise(r => setTimeout(r, 500));

  console.log('步骤4: 设置高通量 (40 LMH)...');
  await makeRequest('POST', '/api/parameters', { flux: 40, aerationIntensity: 5 });
  await makeRequest('POST', '/api/start');
  
  console.log('运行8秒后记录数据...');
  await new Promise(r => setTimeout(r, 8000));
  const state2 = await makeRequest('GET', '/api/state');
  const tmp2 = state2.data.results?.transmembranePressure || 0;
  const cake2 = state2.data.results?.cakeResistance || 0;
  const irr2 = state2.data.results?.irreversibleResistance || 0;
  console.log(`  高通量下 - TMP: ${tmp2.toFixed(4)} kPa, 滤饼阻力: ${(cake2 / 1e12).toFixed(4)} ×10¹² m⁻¹`);

  console.log('\n断言:');
  assert(
    tmp2 > tmp1 * 1.2,
    '高通量下TMP上升应显著更快',
    `TMP_高(${tmp2.toFixed(4)}) > TMP_低(${tmp1.toFixed(4)}) × 1.2`,
    `低通量TMP=${tmp1.toFixed(4)} kPa, 高通量TMP=${tmp2.toFixed(4)} kPa`,
    '通量应显著影响污染速率'
  );

  assert(
    cake2 > cake1,
    '高通量下滤饼阻力应更高',
    `cake2(${(cake2 / 1e12).toFixed(4)}) > cake1(${(cake1 / 1e12).toFixed(4)})`,
    `低通量滤饼阻力=${(cake1 / 1e12).toFixed(4)} ×10¹², 高通量滤饼阻力=${(cake2 / 1e12).toFixed(4)} ×10¹²`
  );

  assert(
    tmp2 > 0 && tmp1 > 0,
    '两种通量下都应产生可测量的TMP',
    'TMP > 0',
    `低通量TMP=${tmp1.toFixed(4)}, 高通量TMP=${tmp2.toFixed(4)}`
  );

  console.log('\n步骤5: 测试高通量下不可逆污染...');
  console.log('设置通量为45 LMH (超过不可逆阈值35)...');
  await makeRequest('POST', '/api/pause');
  await makeRequest('POST', '/api/reset');
  await new Promise(r => setTimeout(r, 500));
  
  await makeRequest('POST', '/api/parameters', { flux: 45, aerationIntensity: 3 });
  await makeRequest('POST', '/api/start');
  
  console.log('运行12秒以积累不可逆污染...');
  await new Promise(r => setTimeout(r, 12000));
  const stateHigh = await makeRequest('GET', '/api/state');
  const irrHigh = stateHigh.data.results?.irreversibleResistance || 0;
  console.log(`  高通量下 - 不可逆阻力: ${(irrHigh / 1e12).toFixed(4)} ×10¹² m⁻¹`);

  assert(
    irrHigh > 0,
    '高通量(>35 LMH)应产生不可逆污染',
    'irreversibleResistance > 0',
    `不可逆阻力=${(irrHigh / 1e12).toFixed(4)} ×10¹² m⁻¹`,
    '膜孔堵塞应产生不可逆阻力'
  );

  await makeRequest('POST', '/api/pause');
}

async function testSnapshotData() {
  console.log('\n========================================');
  console.log('测试3: 后端污染数据的阻力分布');
  console.log('========================================\n');

  console.log('步骤1: 重置并运行模拟以积累数据...');
  await makeRequest('POST', '/api/reset');
  await new Promise(r => setTimeout(r, 500));
  await makeRequest('POST', '/api/parameters', { flux: 30, aerationIntensity: 5 });
  await makeRequest('POST', '/api/start');
  await new Promise(r => setTimeout(r, 3000));
  await makeRequest('POST', '/api/pause');

  console.log('步骤2: 保存快照...');
  const snapshotRes = await makeRequest('POST', '/api/snapshot');
  assert(
    snapshotRes.data.success === true,
    '快照保存应成功',
    'success: true',
    `success: ${snapshotRes.data.success}`
  );

  const snapshotId = snapshotRes.data.snapshotId;
  console.log(`  快照ID: ${snapshotId}`);

  console.log('步骤3: 获取快照详情...');
  const detailRes = await makeRequest('GET', `/api/snapshots/${snapshotId}`);
  const snapshot = detailRes.data;

  console.log('\n断言 - 检查阻力分布数据:');
  assert(
    snapshot.resistance_distribution !== undefined,
    '快照应包含resistance_distribution字段',
    '字段存在',
    snapshot.resistance_distribution ? '字段存在' : '字段缺失'
  );

  assert(
    snapshot.fiber_resistances !== undefined,
    '快照应包含fiber_resistances字段',
    '字段存在',
    snapshot.fiber_resistances ? '字段存在' : '字段缺失'
  );

  assert(
    snapshot.diagnostic_data !== undefined,
    '快照应包含diagnostic_data字段',
    '字段存在',
    snapshot.diagnostic_data ? '字段存在' : '字段缺失'
  );

  if (snapshot.resistance_distribution) {
    const dist = snapshot.resistance_distribution;
    console.log('\n阻力分布详情:');
    console.log(`  膜阻力: ${dist.membrane ? (dist.membrane / 1e12).toFixed(4) : 'N/A'} ×10¹² m⁻¹`);
    console.log(`  滤饼层阻力: ${dist.cake ? (dist.cake / 1e12).toFixed(4) : 'N/A'} ×10¹² m⁻¹`);
    console.log(`  浓差极化阻力: ${dist.concentrationPolarization ? (dist.concentrationPolarization / 1e12).toFixed(4) : 'N/A'} ×10¹² m⁻¹`);
    console.log(`  不可逆阻力: ${dist.irreversible ? (dist.irreversible / 1e12).toFixed(4) : 'N/A'} ×10¹² m⁻¹`);

    assert(
      dist.total !== undefined,
      '阻力分布应包含total字段',
      'total字段存在',
      dist.total ? `total=${(dist.total / 1e12).toFixed(4)}` : 'total字段缺失'
    );

    assert(
      dist.membranePercent !== undefined,
      '阻力分布应包含membranePercent字段',
      'membranePercent字段存在',
      dist.membranePercent !== undefined ? `membranePercent=${dist.membranePercent.toFixed(1)}%` : 'membranePercent字段缺失'
    );

    assert(
      dist.cakePercent !== undefined,
      '阻力分布应包含cakePercent字段',
      'cakePercent字段存在',
      dist.cakePercent !== undefined ? `cakePercent=${dist.cakePercent.toFixed(1)}%` : 'cakePercent字段缺失'
    );

    assert(
      dist.cpPercent !== undefined,
      '阻力分布应包含cpPercent字段',
      'cpPercent字段存在',
      dist.cpPercent !== undefined ? `cpPercent=${dist.cpPercent.toFixed(1)}%` : 'cpPercent字段缺失'
    );

    assert(
      dist.irreversiblePercent !== undefined,
      '阻力分布应包含irreversiblePercent字段',
      'irreversiblePercent字段存在',
      dist.irreversiblePercent !== undefined ? `irreversiblePercent=${dist.irreversiblePercent.toFixed(1)}%` : 'irreversiblePercent字段缺失'
    );
  }

  if (snapshot.fiber_resistances) {
    assert(
      Array.isArray(snapshot.fiber_resistances),
      'fiber_resistances应为数组',
      'Array',
      Array.isArray(snapshot.fiber_resistances) ? 'Array' : typeof snapshot.fiber_resistances
    );

    assert(
      snapshot.fiber_resistances.length === 8,
      'fiber_resistances应包含8根膜丝数据',
      '长度为8',
      `长度为${snapshot.fiber_resistances.length}`
    );

    console.log('\n各膜丝阻力:');
    snapshot.fiber_resistances.forEach((r, i) => {
      console.log(`  膜丝${i + 1}: ${(r / 1e12).toFixed(4)} ×10¹² m⁻¹`);
    });
  }

  if (snapshot.diagnostic_data) {
    const diag = snapshot.diagnostic_data;
    assert(
      diag.resistanceBreakdown !== undefined,
      'diagnostic_data应包含resistanceBreakdown',
      '字段存在',
      diag.resistanceBreakdown ? '字段存在' : '字段缺失'
    );

    assert(
      diag.particleCounts !== undefined,
      'diagnostic_data应包含particleCounts',
      '字段存在',
      diag.particleCounts ? '字段存在' : '字段缺失'
    );

    if (diag.particleCounts) {
      console.log('\n颗粒计数:');
      console.log(`  表面沉积颗粒: ${diag.particleCounts.surfaceDeposited}`);
      console.log(`  膜孔堵塞颗粒: ${diag.particleCounts.poreBlocked}`);
    }
  }

  console.log('\n步骤4: 测试诊断API...');
  const diagRes = await makeRequest('GET', '/api/diagnostics');
  assert(
    diagRes.data.resistanceBreakdown !== undefined,
    '诊断API应返回resistanceBreakdown',
    '字段存在',
    diagRes.data.resistanceBreakdown ? '字段存在' : '字段缺失'
  );

  assert(
    diagRes.data.fiberResistances !== undefined,
    '诊断API应返回fiberResistances',
    '字段存在',
    diagRes.data.fiberResistances ? '字段存在' : '字段缺失'
  );

  console.log('\n步骤5: 测试操作日志...');
  const logsRes = await makeRequest('GET', '/api/logs?limit=10');
  const logs = logsRes.data;
  
  assert(
    Array.isArray(logs),
    '日志API应返回数组',
    'Array',
    Array.isArray(logs) ? `Array(${logs.length})` : typeof logs
  );

  if (logs.length > 0) {
    const log = logs[0];
    assert(
      log.membrane_resistance !== undefined,
      '日志应包含membrane_resistance字段',
      '字段存在',
      log.membrane_resistance !== undefined ? '字段存在' : '字段缺失'
    );

    assert(
      log.shear_stress !== undefined,
      '日志应包含shear_stress字段',
      '字段存在',
      log.shear_stress !== undefined ? '字段存在' : '字段缺失'
    );

    assert(
      log.net_deposition_rate !== undefined,
      '日志应包含net_deposition_rate字段',
      '字段存在',
      log.net_deposition_rate !== undefined ? '字段存在' : '字段缺失'
    );
  }
}

async function runAllTests() {
  console.log('╔══════════════════════════════════════════════╗');
  console.log('║   MBR膜污染模拟系统 - 修复验证测试套件       ║');
  console.log('╚══════════════════════════════════════════════╝');
  console.log(`\n测试时间: ${new Date().toLocaleString()}`);

  console.log('\n启动服务器...');
  try {
    await startServer();
  } catch (e) {
    console.log('错误: 服务器启动失败!', e.message);
    process.exit(1);
  }
  console.log('服务器就绪!');

  try {
    await testAerationEffect();
  } catch (e) {
    console.log('测试1异常:', e.message);
    testResults.failed++;
    testResults.failures.push({
      name: '测试1执行异常',
      passed: false,
      expected: '正常执行',
      actual: e.message
    });
  }

  try {
    await testFluxEffect();
  } catch (e) {
    console.log('测试2异常:', e.message);
    testResults.failed++;
    testResults.failures.push({
      name: '测试2执行异常',
      passed: false,
      expected: '正常执行',
      actual: e.message
    });
  }

  try {
    await testSnapshotData();
  } catch (e) {
    console.log('测试3异常:', e.message);
    testResults.failed++;
    testResults.failures.push({
      name: '测试3执行异常',
      passed: false,
      expected: '正常执行',
      actual: e.message
    });
  }

  stopServer();

  console.log('\n╔══════════════════════════════════════════════╗');
  console.log('║                  测试结果汇总                 ║');
  console.log('╠══════════════════════════════════════════════╣');
  console.log(`║  总断言数: ${String(testResults.passed + testResults.failed).padEnd(30)}║`);
  console.log(`║  通过: ${String(testResults.passed).padEnd(34)}║`);
  console.log(`║  失败: ${String(testResults.failed).padEnd(34)}║`);
  console.log('╚══════════════════════════════════════════════╝');

  if (testResults.failures.length > 0) {
    console.log('\n失败用例明细:');
    console.log('═══════════════════════════════════');
    testResults.failures.forEach((f, i) => {
      console.log(`\n${i + 1}. ${f.name}`);
      console.log(`   期望: ${f.expected}`);
      console.log(`   实际: ${f.actual}`);
      if (f.detail) console.log(`   详情: ${f.detail}`);
    });
  }

  console.log('\n');
  process.exit(testResults.failed > 0 ? 1 : 0);
}

process.on('SIGINT', () => {
  console.log('\n收到中断信号，正在清理...');
  stopServer();
  process.exit(1);
});

runAllTests();
