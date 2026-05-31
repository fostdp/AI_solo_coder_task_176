const { FoulingModel, constants } = require('./foulingModel');

const CLEANING_COSTS = {
  physical: {
    water: 50,
    electricity: 20,
    labor: 100,
    downtime: 30,
    total: 200
  },
  chemical: {
    chemicals: {
      naclo: { name: '次氯酸钠 (NaClO)', cost: 80, dosage: 500, unit: 'mg/L' },
      citric_acid: { name: '柠檬酸', cost: 60, dosage: 2000, unit: 'mg/L' },
      naoh: { name: '氢氧化钠 (NaOH)', cost: 40, dosage: 1000, unit: 'mg/L' },
      edta: { name: 'EDTA', cost: 150, dosage: 100, unit: 'mg/L' }
    },
    water: 100,
    electricity: 50,
    labor: 200,
    downtime: 120,
    baseTotal: 470
  }
};

class CleaningOptimizer {
  constructor() {
    this.cleaningHistory = [];
  }

  optimizeCleaningSchedule(currentState, operationParams, constraints = {}) {
    const {
      flux = 20,
      aerationIntensity = 5,
      currentTMP = 0,
      cakeThickness = 0,
      irreversibleResistance = 0,
      operationTime = 0
    } = currentState;

    const {
      maxAllowedTMP = 30,
      targetRecoveryRate = 0.9,
      maxPhysicalCleaningsPerMonth = 30,
      maxChemicalCleaningsPerMonth = 4
    } = constraints;

    const foulingRate = this.estimateFoulingRate(flux, aerationIntensity, cakeThickness);
    const timeToMaxTMP = this.estimateTimeToTargetTMP(currentTMP, maxAllowedTMP, foulingRate);
    
    const physicalInterval = this.calculatePhysicalInterval(timeToMaxTMP, targetRecoveryRate);
    const chemicalInterval = this.calculateChemicalInterval(irreversibleResistance, flux);

    const recommendations = [];

    if (physicalInterval > 0) {
      recommendations.push({
        type: 'physical',
        interval: Math.round(physicalInterval),
        estimatedCost: CLEANING_COSTS.physical.total,
        estimatedRecovery: 0.85,
        priority: this.getPriority(currentTMP, maxAllowedTMP),
        description: this.generatePhysicalDescription(physicalInterval, currentTMP)
      });
    }

    if (chemicalInterval > 0) {
      const chemicalRecs = this.recommendChemicals(cakeThickness, irreversibleResistance, flux);
      recommendations.push({
        type: 'chemical',
        interval: Math.round(chemicalInterval),
        chemicals: chemicalRecs,
        estimatedCost: CLEANING_COSTS.chemical.baseTotal + chemicalRecs.reduce((sum, c) => sum + c.estimatedCost, 0),
        estimatedRecovery: 0.7,
        priority: irreversibleResistance > constants.R_M * 0.5 ? 'critical' : 'medium',
        description: this.generateChemicalDescription(chemicalInterval, irreversibleResistance)
      });
    }

    return {
      foulingRate,
      timeToMaxTMP,
      physicalInterval: Math.round(physicalInterval),
      chemicalInterval: Math.round(chemicalInterval),
      recommendations,
      costAnalysis: this.calculateCostAnalysis(physicalInterval, chemicalInterval)
    };
  }

  estimateFoulingRate(flux, aerationIntensity, currentCakeThickness) {
    const normalizedFlux = flux / constants.J0;
    const baseRate = normalizedFlux * 1e-9;
    const aerationFactor = 1 - constants.K_AERATION * Math.min(aerationIntensity / 10, 1);
    const cakeFactor = 1 - currentCakeThickness / constants.MAX_CAKE_THICKNESS;
    
    return baseRate * aerationFactor * cakeFactor;
  }

  estimateTimeToTargetTMP(currentTMP, targetTMP, foulingRate) {
    if (foulingRate <= 0) return Infinity;
    
    const tmpIncreaseRate = foulingRate * constants.MU_WATER * constants.R_CAKE_COEFFICIENT;
    const tmpDiff = targetTMP - currentTMP;
    
    if (tmpDiff <= 0) return 0;
    
    return tmpDiff / tmpIncreaseRate;
  }

  calculatePhysicalInterval(timeToMaxTMP, targetRecoveryRate) {
    if (!isFinite(timeToMaxTMP) || timeToMaxTMP <= 0) return -1;
    
    const safetyFactor = 0.7;
    return timeToMaxTMP * safetyFactor;
  }

  calculateChemicalInterval(irreversibleResistance, flux) {
    const irrRatio = irreversibleResistance / constants.R_M;
    
    if (irrRatio < 0.1) return -1;
    
    const baseInterval = 86400 * 30;
    const fluxFactor = Math.max(0.3, 1 - (flux - 30) / 50);
    const irrFactor = Math.max(0.2, 1 - irrRatio);
    
    return baseInterval * fluxFactor * irrFactor;
  }

  recommendChemicals(cakeThickness, irreversibleResistance, flux) {
    const recommendations = [];
    const normalizedFlux = flux / constants.J0;

    if (cakeThickness > constants.MAX_CAKE_THICKNESS * 0.3) {
      recommendations.push({
        ...CLEANING_COSTS.chemical.chemicals.naclo,
        estimatedCost: CLEANING_COSTS.chemical.chemicals.naclo.cost,
        reason: '去除有机污染物和生物膜',
        effectiveness: this.calculateEffectiveness('naclo', cakeThickness, 0)
      });
    }

    if (cakeThickness > constants.MAX_CAKE_THICKNESS * 0.2) {
      recommendations.push({
        ...CLEANING_COSTS.chemical.chemicals.citric_acid,
        estimatedCost: CLEANING_COSTS.chemical.chemicals.citric_acid.cost,
        reason: '去除无机结垢和金属氧化物',
        effectiveness: this.calculateEffectiveness('citric_acid', cakeThickness, 0)
      });
    }

    if (irreversibleResistance > constants.R_M * 0.3) {
      recommendations.push({
        ...CLEANING_COSTS.chemical.chemicals.naoh,
        estimatedCost: CLEANING_COSTS.chemical.chemicals.naoh.cost,
        reason: '碱洗去除有机物和蛋白质',
        effectiveness: this.calculateEffectiveness('naoh', 0, irreversibleResistance)
      });
    }

    if (irreversibleResistance > constants.R_M * 0.5 || normalizedFlux > 1.2) {
      recommendations.push({
        ...CLEANING_COSTS.chemical.chemicals.edta,
        estimatedCost: CLEANING_COSTS.chemical.chemicals.edta.cost,
        reason: '络合剂去除顽固污染物和重金属离子',
        effectiveness: this.calculateEffectiveness('edta', 0, irreversibleResistance)
      });
    }

    return recommendations;
  }

  calculateEffectiveness(chemicalType, cakeThickness, irreversibleResistance) {
    switch (chemicalType) {
      case 'naclo':
        return Math.min(0.9, 0.3 + cakeThickness / constants.MAX_CAKE_THICKNESS * 0.6);
      case 'citric_acid':
        return Math.min(0.85, 0.4 + cakeThickness / constants.MAX_CAKE_THICKNESS * 0.45);
      case 'naoh':
        return Math.min(0.8, 0.2 + irreversibleResistance / (constants.R_M * 3) * 0.6);
      case 'edta':
        return Math.min(0.75, 0.1 + irreversibleResistance / (constants.R_M * 3) * 0.65);
      default:
        return 0.5;
    }
  }

  getPriority(currentTMP, maxAllowedTMP) {
    const ratio = currentTMP / maxAllowedTMP;
    if (ratio > 0.9) return 'critical';
    if (ratio > 0.7) return 'high';
    if (ratio > 0.5) return 'medium';
    return 'low';
  }

  generatePhysicalDescription(interval, currentTMP) {
    const hours = Math.round(interval / 3600);
    if (hours < 1) {
      return `建议立即进行物理清洗，当前TMP已接近阈值`;
    } else if (hours < 24) {
      return `建议每${hours}小时进行一次物理清洗`;
    } else {
      return `建议每${Math.round(hours / 24)}天进行一次物理清洗`;
    }
  }

  generateChemicalDescription(interval, irreversibleResistance) {
    const days = Math.round(interval / 86400);
    const irrPercent = ((irreversibleResistance / constants.R_M) * 100).toFixed(1);
    return `不可逆污染占比${irrPercent}%，建议每${days}天进行一次化学清洗`;
  }

  calculateCostAnalysis(physicalInterval, chemicalInterval) {
    const daysInMonth = 30;
    const secondsInMonth = daysInMonth * 86400;
    
    const physicalPerMonth = physicalInterval > 0 ? Math.ceil(secondsInMonth / physicalInterval) : 0;
    const chemicalPerMonth = chemicalInterval > 0 ? Math.ceil(secondsInMonth / chemicalInterval) : 0;
    
    const physicalCostPerMonth = physicalPerMonth * CLEANING_COSTS.physical.total;
    const chemicalCostPerMonth = chemicalPerMonth * CLEANING_COSTS.chemical.baseTotal;
    
    return {
      physicalCleaningsPerMonth: physicalPerMonth,
      chemicalCleaningsPerMonth: chemicalPerMonth,
      physicalCostPerMonth,
      chemicalCostPerMonth,
      totalMonthlyCost: physicalCostPerMonth + chemicalCostPerMonth,
      costPerDay: (physicalCostPerMonth + chemicalCostPerMonth) / daysInMonth
    };
  }

  recordCleaning(cleaningType, startTime, endTime, effectiveness, cost) {
    this.cleaningHistory.push({
      type: cleaningType,
      startTime,
      endTime,
      duration: endTime - startTime,
      effectiveness,
      cost
    });
  }

  getCleaningHistory(limit = 50) {
    return this.cleaningHistory.slice(-limit).reverse();
  }

  predictCleaningEffectiveness(cleaningType, currentState) {
    const { cakeThickness, irreversibleResistance } = currentState;
    
    if (cleaningType === 'physical') {
      const cakeRemoval = Math.min(0.95, 0.7 + cakeThickness / constants.MAX_CAKE_THICKNESS * 0.25);
      return {
        cakeRemoval,
        irreversibleRemoval: 0,
        totalResistanceReduction: cakeRemoval * (cakeThickness * constants.R_CAKE_COEFFICIENT) / 
          (constants.R_M + cakeThickness * constants.R_CAKE_COEFFICIENT + irreversibleResistance)
      };
    } else if (cleaningType === 'chemical') {
      const cakeRemoval = Math.min(0.6, 0.3 + cakeThickness / constants.MAX_CAKE_THICKNESS * 0.3);
      const irrRemoval = Math.min(0.7, 0.2 + irreversibleResistance / (constants.R_M * 3) * 0.5);
      return {
        cakeRemoval,
        irreversibleRemoval: irrRemoval,
        totalResistanceReduction: (cakeRemoval * cakeThickness * constants.R_CAKE_COEFFICIENT + 
          irrRemoval * irreversibleResistance) / 
          (constants.R_M + cakeThickness * constants.R_CAKE_COEFFICIENT + irreversibleResistance)
      };
    }
    
    return { cakeRemoval: 0, irreversibleRemoval: 0, totalResistanceReduction: 0 };
  }
}

module.exports = {
  CleaningOptimizer,
  CLEANING_COSTS
};
