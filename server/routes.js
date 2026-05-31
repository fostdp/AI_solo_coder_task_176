const express = require('express');
const database = require('./database');
const { FoulingModel } = require('./foulingModel');
const { CleaningOptimizer, CLEANING_COSTS } = require('./cleaningOptimizer');

const router = express.Router();
const model = new FoulingModel();
const cleaningOptimizer = new CleaningOptimizer();

let currentState = {
  flux: 20,
  aerationIntensity: 5,
  modelState: model.getState(),
  results: null,
  isRunning: false,
  simulationTime: 0
};

let simulationInterval = null;

function updateSimulation() {
  if (!currentState.isRunning) return;

  const dt = 0.1;
  const results = model.calculateResistances(
    currentState.flux,
    currentState.aerationIntensity,
    dt
  );

  currentState.results = results;
  currentState.modelState = model.getState();
  currentState.simulationTime += dt;

  if (Math.floor(currentState.simulationTime * 10) % 10 === 0) {
    database.saveOperationLog({
      flux: currentState.flux,
      aerationIntensity: currentState.aerationIntensity,
      transmembranePressure: results.transmembranePressure,
      totalResistance: results.totalResistance,
      membraneResistance: results.membraneResistance,
      cakeResistance: results.cakeResistance,
      concentrationPolarizationResistance: results.concentrationPolarizationResistance,
      irreversibleResistance: results.irreversibleResistance,
      cakeThickness: results.cakeThickness,
      shearStress: results.shearStress,
      depositionRate: results.depositionRate,
      erosionRate: results.erosionRate,
      netDepositionRate: results.netDepositionRate,
      isCleaning: model.isCleaning,
      isChemicalCleaning: model.isChemicalCleaning
    });
  }
}

router.get('/state', (req, res) => {
  res.json({
    ...currentState,
    modelState: model.getState()
  });
});

router.post('/parameters', (req, res) => {
  const { flux, aerationIntensity } = req.body;

  if (flux !== undefined) {
    currentState.flux = Math.max(5, Math.min(50, parseFloat(flux)));
  }
  if (aerationIntensity !== undefined) {
    currentState.aerationIntensity = Math.max(0, Math.min(10, parseFloat(aerationIntensity)));
  }

  res.json({
    success: true,
    flux: currentState.flux,
    aerationIntensity: currentState.aerationIntensity
  });
});

router.post('/start', (req, res) => {
  if (!currentState.isRunning) {
    currentState.isRunning = true;
    
    if (simulationInterval) {
      clearInterval(simulationInterval);
    }
    simulationInterval = setInterval(updateSimulation, 100);
  }

  res.json({ success: true, isRunning: currentState.isRunning });
});

router.post('/pause', (req, res) => {
  currentState.isRunning = false;

  if (simulationInterval) {
    clearInterval(simulationInterval);
    simulationInterval = null;
  }

  res.json({ success: true, isRunning: currentState.isRunning });
});

router.post('/reset', (req, res) => {
  model.reset();
  currentState.simulationTime = 0;
  currentState.results = null;
  currentState.modelState = model.getState();

  res.json({ success: true, state: currentState });
});

router.post('/clean', (req, res) => {
  const { isChemical } = req.body;
  model.startCleaning(isChemical || false);

  setTimeout(() => {
    if (model.isCleaning || model.isChemicalCleaning) {
      model.stopCleaning();
    }
  }, isChemical ? 8000 : 5000);

  res.json({ 
    success: true, 
    isCleaning: model.isCleaning,
    isChemicalCleaning: model.isChemicalCleaning
  });
});

router.get('/logs', (req, res) => {
  const limit = parseInt(req.query.limit) || 100;
  const logs = database.getOperationLogs(limit);
  res.json(logs);
});

router.post('/snapshot', (req, res) => {
  const results = currentState.results || {};
  const diagnosticData = model.getDiagnosticData();
  
  const snapshotId = database.saveFoulingSnapshot({
    flux: currentState.flux,
    aerationIntensity: currentState.aerationIntensity,
    transmembranePressure: results.transmembranePressure || 0,
    totalResistance: results.totalResistance || 1e12,
    membraneResistance: results.membraneResistance || 1e12,
    cakeResistance: results.cakeResistance || 0,
    concentrationPolarizationResistance: results.concentrationPolarizationResistance || 0,
    irreversibleResistance: results.irreversibleResistance || 0,
    cakeThickness: results.cakeThickness || 0,
    depositedParticles: results.depositedParticles || [],
    poreBlockedParticles: results.poreBlockedParticles || [],
    resistanceDistribution: results.resistanceDistribution || {},
    detailedResistance: results.detailedResistance || {},
    fiberResistances: results.fiberResistances || [],
    shearStress: results.shearStress || 0,
    depositionRate: results.depositionRate || 0,
    erosionRate: results.erosionRate || 0,
    netDepositionRate: results.netDepositionRate || 0,
    particleSizeDistribution: results.particleSizeDistribution || [],
    simulationTime: currentState.simulationTime,
    diagnosticData: diagnosticData
  });

  res.json({ success: true, snapshotId, diagnosticData });
});

router.get('/snapshots', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;
  const snapshots = database.getFoulingSnapshots(limit);
  res.json(snapshots);
});

router.get('/snapshots/:id', (req, res) => {
  const snapshot = database.getFoulingSnapshotById(req.params.id);
  if (snapshot) {
    res.json(snapshot);
  } else {
    res.status(404).json({ error: '快照未找到' });
  }
});

router.get('/snapshots/:id/resistance-history', (req, res) => {
  const history = database.getResistanceHistory(req.params.id);
  if (history) {
    res.json(history);
  } else {
    res.status(404).json({ error: '未找到阻力历史' });
  }
});

router.get('/diagnostics', (req, res) => {
  const diagnosticData = model.getDiagnosticData();
  const results = currentState.results || {};
  
  res.json({
    ...diagnosticData,
    currentResults: results,
    simulationTime: currentState.simulationTime,
    flux: currentState.flux,
    aerationIntensity: currentState.aerationIntensity
  });
});

router.get('/resistance-history', (req, res) => {
  const limit = parseInt(req.query.limit) || 100;
  const history = database.getAllResistanceHistory(limit);
  
  res.json(history);
});

router.get('/resistance-analysis', (req, res) => {
  const results = currentState.results || {};
  const detailed = results.detailedResistance || {};
  
  const analysis = {
    totalResistance: results.totalResistance || 1e12,
    transmembranePressure: results.transmembranePressure || 0,
    breakdown: {
      membrane: {
        intrinsic: detailed.membrane?.intrinsic?.value || 0,
        poreBlocking: detailed.membrane?.poreBlocking?.value || 0,
        total: (detailed.membrane?.intrinsic?.value || 0) + (detailed.membrane?.poreBlocking?.value || 0)
      },
      cakeLayer: {
        bySize: detailed.cakeLayer?.bySize || {},
        total: detailed.cakeLayer?.total || 0
      },
      concentrationPolarization: {
        boundaryLayer: detailed.concentrationPolarization?.boundaryLayer || 0,
        gelLayer: detailed.concentrationPolarization?.gelLayer || 0,
        total: detailed.concentrationPolarization?.total || 0
      },
      irreversible: {
        poreBlocking: detailed.irreversible?.poreBlocking || 0,
        chemicalAdsorption: detailed.irreversible?.chemicalAdsorption || 0,
        biofilm: detailed.irreversible?.biofilm || 0,
        total: detailed.irreversible?.total || 0
      }
    },
    distribution: results.resistanceDistribution || {},
    particleSizeDistribution: results.particleSizeDistribution || [],
    recommendations: generateRecommendations(results)
  };
  
  res.json(analysis);
});

function generateRecommendations(results) {
  const recommendations = [];
  const dist = results.resistanceDistribution || {};
  
  if (dist.cakePercent > 30) {
    recommendations.push({
      type: 'warning',
      code: 'HIGH_CAKE_RESISTANCE',
      message: '滤饼层阻力过高，建议增加曝气强度或进行物理清洗',
      priority: 'high'
    });
  }
  
  if (dist.irreversiblePercent > 20) {
    recommendations.push({
      type: 'critical',
      code: 'HIGH_IRREVERSIBLE_RESISTANCE',
      message: '不可逆污染严重，建议立即进行化学清洗',
      priority: 'critical'
    });
  }
  
  if (dist.cpPercent > 25) {
    recommendations.push({
      type: 'info',
      code: 'HIGH_CP_RESISTANCE',
      message: '浓差极化显著，建议降低通量或增加错流速度',
      priority: 'medium'
    });
  }
  
  if (recommendations.length === 0) {
    recommendations.push({
      type: 'success',
      code: 'NORMAL_OPERATION',
      message: '系统运行正常，污染水平在可控范围内',
      priority: 'low'
    });
  }
  
  return recommendations;
}

router.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

router.get('/cleaning-optimization', (req, res) => {
  const results = currentState.results || {};
  const modelState = model.getState();
  
  const currentStateData = {
    flux: currentState.flux,
    aerationIntensity: currentState.aerationIntensity,
    currentTMP: results.transmembranePressure || 0,
    cakeThickness: modelState.cakeThickness || 0,
    irreversibleResistance: modelState.irreversibleResistance || 0,
    operationTime: currentState.simulationTime
  };

  const constraints = {
    maxAllowedTMP: parseFloat(req.query.maxTMP) || 30,
    targetRecoveryRate: parseFloat(req.query.recovery) || 0.9
  };

  const optimization = cleaningOptimizer.optimizeCleaningSchedule(
    currentStateData,
    { flux: currentState.flux, aerationIntensity: currentState.aerationIntensity },
    constraints
  );

  res.json({
    success: true,
    data: optimization
  });
});

router.get('/chemical-recommendations', (req, res) => {
  const results = currentState.results || {};
  const modelState = model.getState();
  
  const chemicals = cleaningOptimizer.recommendChemicals(
    modelState.cakeThickness || 0,
    modelState.irreversibleResistance || 0,
    currentState.flux
  );

  const totalCost = CLEANING_COSTS.chemical.baseTotal + 
    chemicals.reduce((sum, c) => sum + c.estimatedCost, 0);

  res.json({
    success: true,
    data: {
      chemicals,
      baseCost: CLEANING_COSTS.chemical.baseTotal,
      chemicalsCost: chemicals.reduce((sum, c) => sum + c.estimatedCost, 0),
      totalCost,
      cleaningTimeEstimate: 120,
      downtimeEstimate: 180
    }
  });
});

router.get('/cleaning-effectiveness/:type', (req, res) => {
  const type = req.params.type;
  const modelState = model.getState();
  
  const effectiveness = cleaningOptimizer.predictCleaningEffectiveness(
    type,
    {
      cakeThickness: modelState.cakeThickness || 0,
      irreversibleResistance: modelState.irreversibleResistance || 0
    }
  );

  res.json({
    success: true,
    data: effectiveness
  });
});

router.post('/record-cleaning', (req, res) => {
  const { type, startTime, endTime, effectiveness, cost } = req.body;
  
  cleaningOptimizer.recordCleaning(
    type,
    startTime,
    endTime,
    effectiveness,
    cost
  );

  res.json({ success: true });
});

router.get('/cleaning-history', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;
  const history = cleaningOptimizer.getCleaningHistory(limit);
  
  res.json({
    success: true,
    data: history
  });
});

module.exports = { router, getModel: () => model, getState: () => currentState };
