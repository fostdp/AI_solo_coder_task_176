const http = require('http');

const API_BASE = 'localhost:8080';

function makeRequest(path, method = 'GET', data = null) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 8080,
      path: '/api' + path,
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
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (e) {
          resolve({ status: res.statusCode, data: body });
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

async function runTests() {
  console.log('╔══════════════════════════════════════════════╗');
  console.log('║      MBR工程化功能验证测试套件               ║');
  console.log('╚══════════════════════════════════════════════╝\n');

  let passed = 0;
  let failed = 0;

  try {
    console.log('========================================');
    console.log('测试1: 清洗周期优化接口');
    console.log('========================================');
    
    const optResult = await makeRequest('/cleaning-optimization');
    if (optResult.status === 200 && optResult.data.success) {
      console.log('  ✓ 清洗优化接口响应正常');
      console.log(`  ✓ 物理清洗周期: ${optResult.data.data.physicalInterval}秒`);
      console.log(`  ✓ 化学清洗周期: ${optResult.data.data.chemicalInterval}秒`);
      console.log(`  ✓ 月成本估算: ¥${optResult.data.data.costAnalysis.totalMonthlyCost.toFixed(2)}`);
      passed++;
    } else {
      console.log('  ✗ 清洗优化接口失败:', optResult.status);
      failed++;
    }

    console.log('\n========================================');
    console.log('测试2: 化学品推荐接口');
    console.log('========================================');
    
    const chemResult = await makeRequest('/chemical-recommendations');
    if (chemResult.status === 200 && chemResult.data.success) {
      console.log('  ✓ 化学品推荐接口响应正常');
      console.log(`  ✓ 推荐化学品数量: ${chemResult.data.data.chemicals.length}种`);
      console.log(`  ✓ 基础费用: ¥${chemResult.data.data.baseCost}`);
      console.log(`  ✓ 化学品费用: ¥${chemResult.data.data.chemicalsCost}`);
      console.log(`  ✓ 总费用: ¥${chemResult.data.data.totalCost}`);
      passed++;
      
      if (chemResult.data.data.chemicals.length > 0) {
        chemResult.data.data.chemicals.forEach((chem, i) => {
          console.log(`    ${i + 1}. ${chem.name} - 效果: ${(chem.effectiveness * 100).toFixed(0)}%`);
        });
      }
    } else {
      console.log('  ✗ 化学品推荐接口失败:', chemResult.status);
      failed++;
    }

    console.log('\n========================================');
    console.log('测试3: 清洗效果预测接口');
    console.log('========================================');
    
    const effResult = await makeRequest('/cleaning-effectiveness/physical');
    if (effResult.status === 200 && effResult.data.success) {
      console.log('  ✓ 物理清洗效果预测正常');
      console.log(`  ✓ 滤饼去除率: ${(effResult.data.data.cakeRemoval * 100).toFixed(1)}%`);
      console.log(`  ✓ 总阻力降低: ${(effResult.data.data.totalResistanceReduction * 100).toFixed(1)}%`);
      passed++;
    } else {
      console.log('  ✗ 清洗效果预测接口失败:', effResult.status);
      failed++;
    }

    console.log('\n========================================');
    console.log('测试4: 阻力分析接口');
    console.log('========================================');
    
    const resResult = await makeRequest('/resistance-analysis');
    if (resResult.status === 200) {
      console.log('  ✓ 阻力分析接口响应正常');
      console.log(`  ✓ 总阻力: ${(resResult.data.totalResistance / 1e12).toFixed(2)}×10¹² m⁻¹`);
      console.log(`  ✓ TMP: ${resResult.data.transmembranePressure.toFixed(2)} kPa`);
      console.log(`  ✓ 建议数量: ${resResult.data.recommendations.length}条`);
      passed++;
    } else {
      console.log('  ✗ 阻力分析接口失败:', resResult.status);
      failed++;
    }

    console.log('\n========================================');
    console.log('测试5: 启动模拟并验证状态更新');
    console.log('========================================');
    
    await makeRequest('/start', 'POST');
    await new Promise(r => setTimeout(r, 500));
    
    const stateResult = await makeRequest('/state');
    if (stateResult.status === 200 && stateResult.data.isRunning) {
      console.log('  ✓ 模拟已启动');
      console.log(`  ✓ 运行时间: ${stateResult.data.simulationTime.toFixed(1)}秒`);
      passed++;
    } else {
      console.log('  ✗ 模拟启动失败');
      failed++;
    }

    await makeRequest('/pause', 'POST');

    console.log('\n========================================');
    console.log('测试6: 保存快照');
    console.log('========================================');
    
    const snapResult = await makeRequest('/snapshot', 'POST', {});
    if (snapResult.status === 200 && snapResult.data.success) {
      console.log('  ✓ 快照保存成功');
      console.log(`  ✓ 快照ID: ${snapResult.data.snapshotId}`);
      passed++;
    } else {
      console.log('  ✗ 快照保存失败');
      failed++;
    }

    console.log('\n========================================');
    console.log('测试7: 健康检查');
    console.log('========================================');
    
    const healthResult = await makeRequest('/health');
    if (healthResult.status === 200) {
      console.log('  ✓ 服务健康');
      passed++;
    } else {
      console.log('  ✗ 健康检查失败');
      failed++;
    }

  } catch (error) {
    console.log('  ✗ 测试出错:', error.message);
    failed++;
  }

  console.log('\n══════════════════════════════════════════════');
  console.log(`测试结果: ${passed} 通过, ${failed} 失败`);
  console.log('══════════════════════════════════════════════');

  process.exit(failed > 0 ? 1 : 0);
}

setTimeout(runTests, 3000);
