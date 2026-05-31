const MU_WATER = 0.001;
const R_M = 1e12;
const R_CAKE_COEFFICIENT = 1e14;
const R_CP_COEFFICIENT = 5e11;
const R_IRREVERSIBLE_COEFFICIENT = 2e12;
const J0 = 30;
const K_AERATION = 0.8;
const K_SHEAR = 1.5;
const PARTICLE_DENSITY = 1050;
const POROSITY = 0.4;
const MAX_CAKE_THICKNESS = 500e-6;
const IRREVERSIBLE_THRESHOLD = 35;
const MEMBRANE_PORE_DIAMETER = 0.4e-6;
const PORE_BLOCKING_THRESHOLD = 0.3;

const PARTICLE_SIZE_CLASSES = [
  { name: 'colloidal', minDiameter: 0.02e-6, maxDiameter: 0.1e-6, fraction: 0.15, alpha: 5e14 },
  { name: 'fine_silt', minDiameter: 0.1e-6, maxDiameter: 1.0e-6, fraction: 0.35, alpha: 2e14 },
  { name: 'coarse_silt', minDiameter: 1.0e-6, maxDiameter: 10e-6, fraction: 0.35, alpha: 8e13 },
  { name: 'fine_sand', minDiameter: 10e-6, maxDiameter: 100e-6, fraction: 0.15, alpha: 3e13 }
];

let state = {
  time: 0,
  cakeThickness: 0,
  irreversibleResistance: 0,
  depositedParticles: [],
  poreBlockedParticles: [],
  isCleaning: false,
  isChemicalCleaning: false,
  cleaningProgress: 0,
  fiberResistances: new Array(8).fill(R_M),
  flux: 20,
  aerationIntensity: 5,
  lastDepositionRate: 0,
  lastErosionRate: 0,
  lastNetDepositionRate: 0,
  particleSizeCounts: [0, 0, 0, 0]
};

let history = {
  time: [],
  tmp: [],
  cakeResistance: [],
  cpResistance: [],
  irreversibleResistance: [],
  cakeThickness: []
};

function calculateShearStress(aerationIntensity) {
  const gasVelocity = aerationIntensity * 0.1;
  return 0.5 * 1.2 * gasVelocity * gasVelocity * 0.01;
}

function generateParticleDiameter() {
  const rand = Math.random();
  let cumulative = 0;
  
  for (const cls of PARTICLE_SIZE_CLASSES) {
    cumulative += cls.fraction;
    if (rand <= cumulative) {
      const logMin = Math.log10(cls.minDiameter);
      const logMax = Math.log10(cls.maxDiameter);
      const logDiameter = logMin + Math.random() * (logMax - logMin);
      return Math.pow(10, logDiameter);
    }
  }
  
  const lastClass = PARTICLE_SIZE_CLASSES[PARTICLE_SIZE_CLASSES.length - 1];
  return lastClass.minDiameter + Math.random() * (lastClass.maxDiameter - lastClass.minDiameter);
}

function getParticleClass(diameter) {
  for (let i = 0; i < PARTICLE_SIZE_CLASSES.length; i++) {
    if (diameter >= PARTICLE_SIZE_CLASSES[i].minDiameter && diameter < PARTICLE_SIZE_CLASSES[i].maxDiameter) {
      return i;
    }
  }
  return PARTICLE_SIZE_CLASSES.length - 1;
}

function calculatePoreBlockingProbability(diameter) {
  const ratio = diameter / MEMBRANE_PORE_DIAMETER;
  
  if (ratio < PORE_BLOCKING_THRESHOLD) {
    return 0.1 * ratio / PORE_BLOCKING_THRESHOLD;
  } else if (ratio >= PORE_BLOCKING_THRESHOLD && ratio <= 2.0) {
    return 0.3 + 0.5 * (ratio - PORE_BLOCKING_THRESHOLD) / (2.0 - PORE_BLOCKING_THRESHOLD);
  } else {
    return 0.8;
  }
}

function calculateCakeResistance(thickness) {
  let totalResistance = 0;
  state.depositedParticles.forEach(p => {
    const alpha = p.alpha || R_CAKE_COEFFICIENT;
    const volume = (4/3) * Math.PI * Math.pow(p.size / 2, 3);
    const mass = volume * PARTICLE_DENSITY;
    totalResistance += alpha * mass;
  });
  return totalResistance;
}

function calculateConcentrationPolarization(flux) {
  const normalizedFlux = flux / J0;
  return R_CP_COEFFICIENT * normalizedFlux * normalizedFlux;
}

function updateFiberResistances(R_cake, R_cp, R_irr) {
  for (let i = 0; i < 8; i++) {
    const variation = 0.8 + Math.random() * 0.4;
    const cakeVariation = 0.7 + Math.random() * 0.6;
    state.fiberResistances[i] = R_M + R_cake * cakeVariation + R_cp + R_irr * variation;
  }
}

function predictFouling(params) {
  const { flux, aerationIntensity, duration, timeStep } = params;
  
  state.flux = flux;
  state.aerationIntensity = aerationIntensity;
  
  const predictions = [];
  const numSteps = Math.ceil(duration / timeStep);
  
  let cakeThickness = state.cakeThickness;
  let irreversibleResistance = state.irreversibleResistance;
  let depositedCount = state.depositedParticles.length;
  let poreBlockedCount = state.poreBlockedParticles.length;
  
  for (let i = 0; i < numSteps; i++) {
    const time = i * timeStep;
    const shearStress = calculateShearStress(aerationIntensity);
    const normalizedFlux = flux / J0;
    
    const baseDeposition = normalizedFlux * 50e-9;
    const aerationInhibition = K_AERATION * Math.min(aerationIntensity / 10, 1);
    const depositionRate = baseDeposition * (1 - aerationInhibition);
    
    const criticalShear = 0.5;
    const erosionRate = shearStress > criticalShear 
      ? K_SHEAR * (shearStress - criticalShear) * 30e-9 
      : 0;
    
    const netDepositionRate = depositionRate - erosionRate;
    
    cakeThickness = Math.max(0, Math.min(
      cakeThickness + netDepositionRate * timeStep,
      MAX_CAKE_THICKNESS
    ));
    
    if (netDepositionRate > 0 && Math.random() < Math.abs(netDepositionRate) * timeStep * 100) {
      depositedCount++;
      const diameter = generateParticleDiameter();
      const classIndex = getParticleClass(diameter);
      state.particleSizeCounts[classIndex]++;
    }
    
    if (flux > IRREVERSIBLE_THRESHOLD && Math.random() < normalizedFlux * timeStep * 0.3) {
      const diameter = generateParticleDiameter();
      const blockingProb = calculatePoreBlockingProbability(diameter);
      
      if (Math.random() < blockingProb) {
        poreBlockedCount++;
        const incrementalResistance = R_IRREVERSIBLE_COEFFICIENT * 0.001 * (flux / J0);
        irreversibleResistance = Math.min(
          irreversibleResistance + incrementalResistance,
          R_M * 3
        );
      }
    }
    
    const R_cake = R_CAKE_COEFFICIENT * (1 - POROSITY) / (PARTICLE_DENSITY * 2e-6) * cakeThickness;
    const R_cp = calculateConcentrationPolarization(flux);
    const R_total = R_M + R_cake + R_cp + irreversibleResistance;
    const TMP = flux * MU_WATER * R_total / 1000;
    
    predictions.push({
      time,
      transmembranePressure: TMP,
      totalResistance: R_total,
      cakeResistance: R_cake,
      concentrationPolarizationResistance: R_cp,
      irreversibleResistance,
      cakeThickness,
      shearStress,
      depositedCount,
      poreBlockedCount
    });
  }
  
  return predictions;
}

function optimizeCleaningCycle(params) {
  const { flux, aerationIntensity, targetTMP, maxTMP, costPhysical, costChemical } = params;
  
  const predictions = predictFouling({
    flux,
    aerationIntensity,
    duration: 3600,
    timeStep: 10
  });
  
  let timeToTarget = null;
  let timeToMax = null;
  
  for (const pred of predictions) {
    if (timeToTarget === null && pred.transmembranePressure >= targetTMP) {
      timeToTarget = pred.time;
    }
    if (timeToMax === null && pred.transmembranePressure >= maxTMP) {
      timeToMax = pred.time;
    }
  }
  
  const recommendations = [];
  
  if (timeToTarget) {
    recommendations.push({
      type: 'physical',
      interval: Math.round(timeToTarget * 0.8),
      costEstimate: costPhysical,
      description: `建议每${Math.round(timeToTarget * 0.8)}秒进行物理清洗`
    });
  }
  
  if (timeToMax) {
    recommendations.push({
      type: 'chemical',
      interval: Math.round(timeToMax * 0.9),
      costEstimate: costChemical,
      description: `建议每${Math.round(timeToMax * 0.9)}秒进行化学清洗`
    });
  }
  
  if (predictions.length > 0) {
    const finalPred = predictions[predictions.length - 1];
    if (finalPred.irreversibleResistance > R_M * 0.5) {
      recommendations.push({
        type: 'maintenance',
        priority: 'high',
        description: '不可逆污染严重，建议更换膜组件'
      });
    }
  }
  
  return {
    timeToTarget,
    timeToMax,
    recommendations,
    predictions: predictions.filter((_, i) => i % 10 === 0)
  };
}

self.onmessage = function(e) {
  const { type, data } = e.data;
  
  switch (type) {
    case 'INIT':
      state = { ...state, ...data };
      self.postMessage({ type: 'INIT_COMPLETE', data: { success: true } });
      break;
      
    case 'PREDICT':
      const predictions = predictFouling(data);
      self.postMessage({ type: 'PREDICT_COMPLETE', data: predictions });
      break;
      
    case 'OPTIMIZE_CLEANING':
      const optimization = optimizeCleaningCycle(data);
      self.postMessage({ type: 'OPTIMIZE_COMPLETE', data: optimization });
      break;
      
    case 'UPDATE_STATE':
      state = { ...state, ...data };
      break;
      
    case 'RESET':
      state = {
        time: 0,
        cakeThickness: 0,
        irreversibleResistance: 0,
        depositedParticles: [],
        poreBlockedParticles: [],
        isCleaning: false,
        isChemicalCleaning: false,
        cleaningProgress: 0,
        fiberResistances: new Array(8).fill(R_M),
        flux: 20,
        aerationIntensity: 5,
        lastDepositionRate: 0,
        lastErosionRate: 0,
        lastNetDepositionRate: 0,
        particleSizeCounts: [0, 0, 0, 0]
      };
      history = {
        time: [],
        tmp: [],
        cakeResistance: [],
        cpResistance: [],
        irreversibleResistance: [],
        cakeThickness: []
      };
      self.postMessage({ type: 'RESET_COMPLETE', data: { success: true } });
      break;
      
    default:
      self.postMessage({ type: 'ERROR', data: { message: 'Unknown command' } });
  }
};
