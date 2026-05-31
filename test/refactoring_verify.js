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

async function testPSD() {
  console.log('\n========================================');
  console.log('测试1: 粒径分布(PSD)模型验证');
  console.log('========================================\n');

  const { FoulingModel, ParticleSizeDistribution, constants } = require('../server/foulingModel');
  
  console.log('步骤1: 测试PSD初始化...');
  const psd = new ParticleSizeDistribution();
  assert(
    psd.classes.length === 4,
    'PSD应包含4个粒径类别',
    '4个类别',
    `${psd.classes.length}个类别`
  );

  console.log('步骤2: 测试粒径生成...');
  const diameters = [];
  for (let i = 0; i < 1000; i++) {
    diameters.push(psd.generateParticleDiameter());
  }
  
  const minDiameter = Math.min(...diameters);
  const maxDiameter = Math.max(...diameters);
  assert(
    minDiameter >= 0.02e-6,
    '最小粒径应>=0.02μm',
    '>=0.02μm',
    `${(minDiameter * 1e6).toFixed(3)}μm`
  );
  assert(
    maxDiameter <= 100e-6,
    '最大粒径应<=100μm',
    '<=100μm',
    `${(maxDiameter * 1e6).toFixed(3)}μm`
  );

  console.log('步骤3: 测试粒径分类...');
  const class0 = psd.getParticleClass(0.05e-6);
  assert(class0 === 0, '0.05μm应归类为colloidal(类别0)', '类别0', `类别${class0}`);
  
  const class1 = psd.getParticleClass(0.5e-6);
  assert(class1 === 1, '0.5μm应归类为fine_silt(类别1)', '类别1', `类别${class1}`);
  
  const class2 = psd.getParticleClass(5e-6);
  assert(class2 === 2, '5μm应归类为coarse_silt(类别2)', '类别2', `类别${class2}`);
  
  const class3 = psd.getParticleClass(50e-6);
  assert(class3 === 3, '50μm应归类为fine_sand(类别3)', '类别3', `类别${class3}`);

  console.log('步骤4: 测试膜孔堵塞概率...');
  const probSmall = psd.calculatePoreBlockingProbability(0.01e-6);
  const probMedium = psd.calculatePoreBlockingProbability(0.5e-6);
  const probLarge = psd.calculatePoreBlockingProbability(5e-6);
  
  assert(
    probSmall < 0.2,
    '小颗粒(<0.1μm)堵塞概率应低',
    '<0.2',
    probSmall.toFixed(3)
  );
  assert(
    probMedium > 0.3 && probMedium < 0.8,
    '中等颗粒(0.5μm)堵塞概率应中等',
    '0.3-0.8',
    probMedium.toFixed(3)
  );
  assert(
    probLarge > 0.5,
    '大颗粒(5μm)堵塞概率应高',
    '>0.5',
    probLarge.toFixed(3)
  );

  console.log('步骤5: 测试PSD统计...');
  for (let i = 0; i < 100; i++) {
    const d = psd.generateParticleDiameter();
    psd.addParticle(d, true);
  }
  const summary = psd.getSummary();
  assert(
    summary.length === 4,
    'PSD摘要应包含4个类别的统计',
    '4个类别',
    `${summary.length}个类别`
  );
  assert(
    summary[0].count + summary[1].count + summary[2].count + summary[3].count === 100,
    '所有类别粒子计数之和应为100',
    '100',
    summary.reduce((sum, s) => sum + s.count, 0)
  );
}

async function testResistanceStructure() {
  console.log('\n========================================');
  console.log('测试2: 阻力结构化存储验证');
  console.log('========================================\n');

  const { ResistanceStructure, constants } = require('../server/foulingModel');
  
  console.log('步骤1: 初始化阻力结构...');
  const rs = new ResistanceStructure();
  assert(
    rs.total === constants.R_M,
    '初始总阻力应等于膜本征阻力',
    `${constants.R_M}`,
    rs.total
  );
  assert(
    rs.distribution.membrane === 100,
    '初始膜阻力占比应为100%',
    '100%',
    `${rs.distribution.membrane}%`
  );

  console.log('步骤2: 更新阻力结构...');
  const cakeResistance = 0.5e12;
  const poreBlocking = 0.1e12;
  const cpResistance = 0.3e12;
  const irrResistance = 0.2e12;
  
  rs.update(cakeResistance, poreBlocking, cpResistance, irrResistance);
  
  const expectedTotal = constants.R_M + poreBlocking + cakeResistance + cpResistance + irrResistance;
  assert(
    Math.abs(rs.total - expectedTotal) < 1,
    '总阻力应等于各部分之和',
    expectedTotal,
    rs.total
  );

  console.log('步骤3: 验证阻力分布百分比...');
  const dist = rs.distribution;
  const totalPercent = dist.membrane + dist.cakeLayer + dist.concentrationPolarization + dist.irreversible;
  assert(
    Math.abs(totalPercent - 100) < 0.01,
    '各部分阻力百分比之和应为100%',
    '100%',
    `${totalPercent.toFixed(2)}%`
  );

  assert(
    dist.cakeLayer > 0,
    '滤饼层阻力占比应>0',
    '>0',
    `${dist.cakeLayer.toFixed(2)}%`
  );
  assert(
    dist.irreversible > 0,
    '不可逆阻力占比应>0',
    '>0',
    `${dist.irreversible.toFixed(2)}%`
  );

  console.log('步骤4: 获取详细阻力分解...');
  const breakdown = rs.getDetailedBreakdown();
  
  assert(
    breakdown.membrane.intrinsic.value === constants.R_M,
    '详细分解应包含膜本征阻力',
    constants.R_M,
    breakdown.membrane.intrinsic.value
  );
  assert(
    breakdown.membrane.poreBlocking.value === poreBlocking,
    '详细分解应包含膜孔堵塞阻力',
    poreBlocking,
    breakdown.membrane.poreBlocking.value
  );
  assert(
    breakdown.cakeLayer.bySize.colloidal.value > 0,
    '滤饼层阻力应按粒径分解为胶体颗粒部分',
    '>0',
    breakdown.cakeLayer.bySize.colloidal.value
  );
  assert(
    breakdown.cakeLayer.bySize.fineSilt.value > 0,
    '滤饼层阻力应按粒径分解为细粉砂部分',
    '>0',
    breakdown.cakeLayer.bySize.fineSilt.value
  );
  assert(
    breakdown.irreversible.total === irrResistance,
    '不可逆阻力总计应正确',
    irrResistance,
    breakdown.irreversible.total
  );

  console.log('步骤5: 重置阻力结构...');
  rs.reset();
  assert(
    rs.total === constants.R_M,
    '重置后总阻力应恢复为膜本征阻力',
    constants.R_M,
    rs.total
  );
  assert(
    rs.cakeLayer.total === 0,
    '重置后滤饼层阻力应为0',
    '0',
    rs.cakeLayer.total
  );
}

async function testFoulingKinetics() {
  console.log('\n========================================');
  console.log('测试3: 污染动力学框架验证');
  console.log('========================================\n');

  const { FoulingKinetics, FoulingLayer, ParticleSizeDistribution, ResistanceStructure, constants } = require('../server/foulingModel');
  
  console.log('步骤1: 初始化动力学框架...');
  const kinetics = new FoulingKinetics({ area: 1.0, aerationIntensity: 5 });
  
  assert(
    kinetics.psd instanceof ParticleSizeDistribution,
    '应包含PSD实例',
    'ParticleSizeDistribution实例',
    typeof kinetics.psd
  );
  assert(
    kinetics.resistanceStructure instanceof ResistanceStructure,
    '应包含阻力结构实例',
    'ResistanceStructure实例',
    typeof kinetics.resistanceStructure
  );
  assert(
    kinetics.cakeLayer instanceof FoulingLayer,
    '应包含滤饼层实例',
    'FoulingLayer实例',
    typeof kinetics.cakeLayer
  );
  assert(
    kinetics.poreLayer instanceof FoulingLayer,
    '应包含膜孔层实例',
    'FoulingLayer实例',
    typeof kinetics.poreLayer
  );

  console.log('步骤2: 测试沉积速率计算...');
  const depRate = kinetics.calculateDepositionRate(30, 0.5);
  const eroRate = kinetics.calculateErosionRate(0.5);
  const netRate = kinetics.calculateNetRate(depRate, eroRate);
  
  assert(
    depRate > 0,
    '沉积速率应>0',
    '>0',
    depRate.toExponential(2)
  );
  assert(
    eroRate >= 0,
    '侵蚀速率应>=0',
    '>=0',
    eroRate.toExponential(2)
  );
  assert(
    netRate === depRate - eroRate,
    '净速率应等于沉积-侵蚀',
    `${depRate - eroRate}`,
    netRate
  );

  console.log('步骤3: 测试动力学更新...');
  kinetics.update(30, 5, 0.3, 0.1);
  
  assert(
    kinetics.rates.deposition > 0,
    '更新后沉积速率应>0',
    '>0',
    kinetics.rates.deposition.toExponential(2)
  );
  assert(
    typeof kinetics.rates.net === 'number',
    '净速率应是数值',
    'number',
    typeof kinetics.rates.net
  );

  console.log('步骤4: 测试高曝气下净速率降低...');
  const kinetics2 = new FoulingKinetics({ area: 1.0, aerationIntensity: 1 });
  kinetics2.update(30, 1, 0.1, 0.1);
  const netRateLowAeration = kinetics2.rates.net;
  
  const kinetics3 = new FoulingKinetics({ area: 1.0, aerationIntensity: 8 });
  kinetics3.update(30, 8, 0.8, 0.1);
  const netRateHighAeration = kinetics3.rates.net;
  
  assert(
    netRateLowAeration > netRateHighAeration,
    '高曝气下净沉积速率应低于低曝气',
    `${netRateLowAeration.toExponential(2)} > ${netRateHighAeration.toExponential(2)}`,
    `低曝气净速率=${netRateLowAeration.toExponential(2)}, 高曝气净速率=${netRateHighAeration.toExponential(2)}`
  );

  console.log('步骤5: 测试清洗功能...');
  kinetics.cakeLayer.addParticle({ size: 1e-6, alpha: 1e14 });
  const beforeClean = kinetics.cakeLayer.particles.length;
  
  kinetics.clean(false, 0.5);
  const afterPhysicalClean = kinetics.cakeLayer.particles.length;
  
  assert(
    afterPhysicalClean <= beforeClean,
    '物理清洗应减少滤饼层颗粒',
    `<=${beforeClean}`,
    afterPhysicalClean
  );
}

async function testFoulingModel() {
  console.log('\n========================================');
  console.log('测试4: 重构后的FoulingModel验证');
  console.log('========================================\n');

  const { FoulingModel, constants } = require('../server/foulingModel');
  
  console.log('步骤1: 初始化模型...');
  const model = new FoulingModel();
  
  assert(
    model.kinetics !== undefined,
    '应包含kinetics实例',
    'FoulingKinetics实例',
    typeof model.kinetics
  );

  console.log('步骤2: 计算阻力...');
  const results = model.calculateResistances(30, 5, 0.1);
  
  assert(
    results.transmembranePressure > 0,
    'TMP应>0',
    '>0 kPa',
    `${results.transmembranePressure.toFixed(2)} kPa`
  );
  assert(
    results.totalResistance > constants.R_M,
    '总阻力应>膜本征阻力',
    `>${constants.R_M}`,
    results.totalResistance
  );
  assert(
    results.detailedResistance !== undefined,
    '应返回详细阻力分解',
    '存在',
    results.detailedResistance ? '存在' : '缺失'
  );
  assert(
    results.particleSizeDistribution !== undefined,
    '应返回粒径分布统计',
    '存在',
    results.particleSizeDistribution ? '存在' : '缺失'
  );

  console.log('步骤3: 验证阻力分布完整性...');
  const dist = results.resistanceDistribution;
  
  assert(
    dist.membranePercent !== undefined,
    '应包含膜阻力百分比',
    '存在',
    dist.membranePercent !== undefined ? '存在' : '缺失'
  );
  assert(
    dist.cakePercent !== undefined,
    '应包含滤饼层阻力百分比',
    '存在',
    dist.cakePercent !== undefined ? '存在' : '缺失'
  );
  assert(
    dist.cpPercent !== undefined,
    '应包含浓差极化阻力百分比',
    '存在',
    dist.cpPercent !== undefined ? '存在' : '缺失'
  );
  assert(
    dist.irreversiblePercent !== undefined,
    '应包含不可逆阻力百分比',
    '存在',
    dist.irreversiblePercent !== undefined ? '存在' : '缺失'
  );

  console.log('步骤4: 验证详细阻力分解...');
  const detailed = results.detailedResistance;
  
  assert(
    detailed.membrane !== undefined,
    '详细分解应包含膜阻力',
    '存在',
    detailed.membrane ? '存在' : '缺失'
  );
  assert(
    detailed.cakeLayer?.bySize !== undefined,
    '详细分解应包含滤饼层按粒径分解',
    '存在',
    detailed.cakeLayer?.bySize ? '存在' : '缺失'
  );
  assert(
    detailed.irreversible?.total !== undefined,
    '详细分解应包含不可逆阻力总计',
    '存在',
    detailed.irreversible?.total !== undefined ? '存在' : '缺失'
  );

  console.log('步骤5: 验证诊断数据...');
  const diag = model.getDiagnosticData();
  
  assert(
    diag.resistanceBreakdown !== undefined,
    '诊断数据应包含阻力分解',
    '存在',
    diag.resistanceBreakdown ? '存在' : '缺失'
  );
  assert(
    diag.particleSizeDistribution !== undefined,
    '诊断数据应包含粒径分布',
    '存在',
    diag.particleSizeDistribution ? '存在' : '缺失'
  );
  assert(
    diag.kinetics !== undefined,
    '诊断数据应包含动力学信息',
    '存在',
    diag.kinetics ? '存在' : '缺失'
  );
}

async function testAPI() {
  console.log('\n========================================');
  console.log('测试5: API接口重构验证');
  console.log('========================================\n');

  console.log('步骤1: 测试阻力分析API...');
  const analysisRes = await makeRequest('GET', '/api/resistance-analysis');
  const analysis = analysisRes.data;
  
  assert(
    analysis.breakdown !== undefined,
    '阻力分析应包含breakdown字段',
    '存在',
    analysis.breakdown ? '存在' : '缺失'
  );
  assert(
    analysis.breakdown.membrane !== undefined,
    '阻力分析应包含膜阻力分解',
    '存在',
    analysis.breakdown.membrane ? '存在' : '缺失'
  );
  assert(
    analysis.breakdown.cakeLayer?.bySize !== undefined,
    '阻力分析应包含滤饼层按粒径分解',
    '存在',
    analysis.breakdown.cakeLayer?.bySize ? '存在' : '缺失'
  );
  assert(
    analysis.recommendations !== undefined,
    '阻力分析应包含建议',
    '存在',
    analysis.recommendations ? '存在' : '缺失'
  );
  assert(
    Array.isArray(analysis.recommendations),
    '建议应是数组',
    'Array',
    Array.isArray(analysis.recommendations) ? 'Array' : typeof analysis.recommendations
  );

  console.log('步骤2: 测试保存快照（含详细阻力）...');
  await makeRequest('POST', '/api/parameters', { flux: 35, aerationIntensity: 5 });
  await makeRequest('POST', '/api/start');
  await new Promise(r => setTimeout(r, 3000));
  await makeRequest('POST', '/api/pause');
  
  const snapshotRes = await makeRequest('POST', '/api/snapshot');
  const snapshot = snapshotRes.data;
  
  assert(
    snapshot.success === true,
    '快照保存应成功',
    'success: true',
    `success: ${snapshot.success}`
  );

  console.log('步骤3: 获取快照并验证详细阻力...');
  const detailRes = await makeRequest('GET', `/api/snapshots/${snapshot.snapshotId}`);
  const snapshotDetail = detailRes.data;
  
  assert(
    snapshotDetail.detailed_resistance !== undefined,
    '快照应包含detailed_resistance',
    '存在',
    snapshotDetail.detailed_resistance ? '存在' : '缺失'
  );
  assert(
    snapshotDetail.particle_size_distribution !== undefined,
    '快照应包含particle_size_distribution',
    '存在',
    snapshotDetail.particle_size_distribution ? '存在' : '缺失'
  );

  if (snapshotDetail.detailed_resistance) {
    const dr = snapshotDetail.detailed_resistance;
    assert(
      dr.membrane?.intrinsic?.value !== undefined,
      '详细阻力应包含膜本征阻力值',
      '存在',
      dr.membrane?.intrinsic?.value !== undefined ? '存在' : '缺失'
    );
    assert(
      dr.cakeLayer?.bySize?.colloidal?.value !== undefined,
      '详细阻力应包含胶体颗粒阻力',
      '存在',
      dr.cakeLayer?.bySize?.colloidal?.value !== undefined ? '存在' : '缺失'
    );
    assert(
      dr.irreversible?.total !== undefined,
      '详细阻力应包含不可逆阻力总计',
      '存在',
      dr.irreversible?.total !== undefined ? '存在' : '缺失'
    );
  }

  console.log('步骤4: 测试阻力历史API...');
  const historyRes = await makeRequest('GET', '/api/resistance-history?limit=10');
  const history = historyRes.data;
  
  assert(
    Array.isArray(history),
    '阻力历史应是数组',
    'Array',
    Array.isArray(history) ? 'Array' : typeof history
  );

  if (history.length > 0) {
    const record = history[0];
    assert(
      record.cake_total !== undefined,
      '阻力历史应包含cake_total',
      '存在',
      record.cake_total !== undefined ? '存在' : '缺失'
    );
    assert(
      record.irr_total !== undefined,
      '阻力历史应包含irr_total',
      '存在',
      record.irr_total !== undefined ? '存在' : '缺失'
    );
  }

  console.log('步骤5: 测试快照阻力历史...');
  const snapHistoryRes = await makeRequest('GET', `/api/snapshots/${snapshot.snapshotId}/resistance-history`);
  const snapHistory = snapHistoryRes.data;
  
  assert(
    Array.isArray(snapHistory),
    '快照阻力历史应是数组',
    'Array',
    Array.isArray(snapHistory) ? 'Array' : typeof snapHistory
  );
}

async function runAllTests() {
  console.log('╔══════════════════════════════════════════════╗');
  console.log('║   MBR膜污染模型重构验证测试套件               ║');
  console.log('║   统一污染动力学框架 + 粒径分布 + 结构化阻力   ║');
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
    await testPSD();
  } catch (e) {
    console.log('测试1异常:', e.message);
    console.log(e.stack);
    testResults.failed++;
    testResults.failures.push({
      name: '测试1执行异常',
      passed: false,
      expected: '正常执行',
      actual: e.message
    });
  }

  try {
    await testResistanceStructure();
  } catch (e) {
    console.log('测试2异常:', e.message);
    console.log(e.stack);
    testResults.failed++;
    testResults.failures.push({
      name: '测试2执行异常',
      passed: false,
      expected: '正常执行',
      actual: e.message
    });
  }

  try {
    await testFoulingKinetics();
  } catch (e) {
    console.log('测试3异常:', e.message);
    console.log(e.stack);
    testResults.failed++;
    testResults.failures.push({
      name: '测试3执行异常',
      passed: false,
      expected: '正常执行',
      actual: e.message
    });
  }

  try {
    await testFoulingModel();
  } catch (e) {
    console.log('测试4异常:', e.message);
    console.log(e.stack);
    testResults.failed++;
    testResults.failures.push({
      name: '测试4执行异常',
      passed: false,
      expected: '正常执行',
      actual: e.message
    });
  }

  try {
    await testAPI();
  } catch (e) {
    console.log('测试5异常:', e.message);
    console.log(e.stack);
    testResults.failed++;
    testResults.failures.push({
      name: '测试5执行异常',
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
