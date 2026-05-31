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
const CLEANING_EFFICIENCY = 0.95;
const CHEMICAL_CLEANING_EFFICIENCY = 0.7;
const IRREVERSIBLE_THRESHOLD = 35;
const MEMBRANE_FIBERS = 8;

const PARTICLE_SIZE_CLASSES = [
  { name: 'colloidal', minDiameter: 0.02e-6, maxDiameter: 0.1e-6, fraction: 0.15, alpha: 5e14 },
  { name: 'fine_silt', minDiameter: 0.1e-6, maxDiameter: 1.0e-6, fraction: 0.35, alpha: 2e14 },
  { name: 'coarse_silt', minDiameter: 1.0e-6, maxDiameter: 10e-6, fraction: 0.35, alpha: 8e13 },
  { name: 'fine_sand', minDiameter: 10e-6, maxDiameter: 100e-6, fraction: 0.15, alpha: 3e13 }
];

const MEMBRANE_PORE_DIAMETER = 0.4e-6;
const PORE_BLOCKING_THRESHOLD = 0.3;

class ParticleSizeDistribution {
  constructor() {
    this.classes = PARTICLE_SIZE_CLASSES.map(cls => ({
      ...cls,
      count: 0,
      depositedMass: 0,
      resistanceContribution: 0
    }));
  }

  getParticleClass(diameter) {
    for (let i = 0; i < this.classes.length; i++) {
      if (diameter >= this.classes[i].minDiameter && diameter < this.classes[i].maxDiameter) {
        return i;
      }
    }
    return this.classes.length - 1;
  }

  generateParticleDiameter() {
    const rand = Math.random();
    let cumulative = 0;
    
    for (const cls of this.classes) {
      cumulative += cls.fraction;
      if (rand <= cumulative) {
        const logMin = Math.log10(cls.minDiameter);
        const logMax = Math.log10(cls.maxDiameter);
        const logDiameter = logMin + Math.random() * (logMax - logMin);
        return Math.pow(10, logDiameter);
      }
    }
    
    const lastClass = this.classes[this.classes.length - 1];
    return lastClass.minDiameter + Math.random() * (lastClass.maxDiameter - lastClass.minDiameter);
  }

  calculatePoreBlockingProbability(diameter) {
    const ratio = diameter / MEMBRANE_PORE_DIAMETER;
    
    if (ratio < PORE_BLOCKING_THRESHOLD) {
      return 0.1 * ratio / PORE_BLOCKING_THRESHOLD;
    } else if (ratio >= PORE_BLOCKING_THRESHOLD && ratio <= 2.0) {
      return 0.3 + 0.5 * (ratio - PORE_BLOCKING_THRESHOLD) / (2.0 - PORE_BLOCKING_THRESHOLD);
    } else {
      return 0.8;
    }
  }

  calculateDepositionProbability(diameter, shearStress) {
    const logDiameter = Math.log10(diameter);
    const baseProbability = 0.5 + 0.3 * (logDiameter - Math.log10(0.1e-6)) / 
                            (Math.log10(100e-6) - Math.log10(0.1e-6));
    
    const criticalShear = 0.5;
    const shearReduction = shearStress > criticalShear 
      ? Math.min(0.8, (shearStress - criticalShear) * 0.5) 
      : 0;
    
    return Math.max(0, baseProbability - shearReduction);
  }

  reset() {
    this.classes.forEach(cls => {
      cls.count = 0;
      cls.depositedMass = 0;
      cls.resistanceContribution = 0;
    });
  }

  addParticle(diameter, isDeposited = true) {
    const classIndex = this.getParticleClass(diameter);
    this.classes[classIndex].count++;
    
    if (isDeposited) {
      const volume = (4/3) * Math.PI * Math.pow(diameter / 2, 3);
      const mass = volume * PARTICLE_DENSITY;
      this.classes[classIndex].depositedMass += mass;
    }
    
    return classIndex;
  }

  getSummary() {
    return this.classes.map(cls => ({
      name: cls.name,
      diameterRange: `${(cls.minDiameter * 1e6).toFixed(2)}-${(cls.maxDiameter * 1e6).toFixed(2)} μm`,
      count: cls.count,
      depositedMass: cls.depositedMass,
      fraction: cls.fraction
    }));
  }
}

class FoulingLayer {
  constructor(type, config) {
    this.type = type;
    this.config = config;
    this.thickness = 0;
    this.resistance = 0;
    this.particles = [];
    this.isReversible = config.isReversible !== false;
  }

  addParticle(particle) {
    this.particles.push(particle);
    this.updateThickness();
    this.updateResistance();
  }

  removeParticles(count) {
    const removed = this.particles.splice(0, Math.min(count, this.particles.length));
    this.updateThickness();
    this.updateResistance();
    return removed;
  }

  updateThickness() {
    if (this.type === 'cake') {
      let totalVolume = 0;
      this.particles.forEach(p => {
        totalVolume += (4/3) * Math.PI * Math.pow(p.size / 2, 3);
      });
      this.thickness = totalVolume / (1 - POROSITY) / this.config.area;
      this.thickness = Math.min(this.thickness, MAX_CAKE_THICKNESS);
    } else if (this.type === 'pore') {
      this.thickness = Math.min(1, this.particles.length / this.config.maxPores);
    }
  }

  updateResistance() {
    if (this.type === 'cake') {
      let totalResistance = 0;
      this.particles.forEach(p => {
        const alpha = p.alpha || R_CAKE_COEFFICIENT;
        const volume = (4/3) * Math.PI * Math.pow(p.size / 2, 3);
        const mass = volume * PARTICLE_DENSITY;
        totalResistance += alpha * mass;
      });
      this.resistance = totalResistance / this.config.area;
    } else if (this.type === 'pore') {
      this.resistance = this.thickness * this.config.maxResistance;
    }
  }

  clean(efficiency, isChemical = false) {
    if (!this.isReversible && !isChemical) return 0;
    
    const removeCount = Math.ceil(this.particles.length * efficiency);
    const removed = this.removeParticles(removeCount);
    return removed.length;
  }

  reset() {
    this.thickness = 0;
    this.resistance = 0;
    this.particles = [];
  }

  getDiagnostics() {
    return {
      type: this.type,
      thickness: this.thickness,
      resistance: this.resistance,
      particleCount: this.particles.length,
      isReversible: this.isReversible
    };
  }
}

class ResistanceStructure {
  constructor() {
    this.membrane = {
      intrinsic: R_M,
      poreBlocking: 0,
      adsorption: 0
    };
    this.cakeLayer = {
      colloidal: 0,
      fineSilt: 0,
      coarseSilt: 0,
      fineSand: 0,
      total: 0
    };
    this.concentrationPolarization = {
      boundaryLayer: 0,
      gelLayer: 0,
      total: 0
    };
    this.irreversible = {
      poreBlocking: 0,
      chemicalAdsorption: 0,
      biofilm: 0,
      total: 0
    };
    this.total = R_M;
    this.distribution = {
      membrane: 100,
      cakeLayer: 0,
      concentrationPolarization: 0,
      irreversible: 0
    };
  }

  update(cakeLayer, poreBlocking, cpResistance, irrResistance) {
    this.membrane.poreBlocking = poreBlocking;
    
    this.cakeLayer.total = cakeLayer;
    this.cakeLayer.colloidal = cakeLayer * 0.2;
    this.cakeLayer.fineSilt = cakeLayer * 0.4;
    this.cakeLayer.coarseSilt = cakeLayer * 0.3;
    this.cakeLayer.fineSand = cakeLayer * 0.1;
    
    this.concentrationPolarization.total = cpResistance;
    this.concentrationPolarization.boundaryLayer = cpResistance * 0.7;
    this.concentrationPolarization.gelLayer = cpResistance * 0.3;
    
    this.irreversible.total = irrResistance;
    this.irreversible.poreBlocking = irrResistance * 0.6;
    this.irreversible.chemicalAdsorption = irrResistance * 0.3;
    this.irreversible.biofilm = irrResistance * 0.1;
    
    this.total = this.membrane.intrinsic + this.membrane.poreBlocking + 
                 this.cakeLayer.total + this.concentrationPolarization.total + 
                 this.irreversible.total;
    
    this.distribution = {
      membrane: ((this.membrane.intrinsic + this.membrane.poreBlocking) / this.total) * 100,
      cakeLayer: (this.cakeLayer.total / this.total) * 100,
      concentrationPolarization: (this.concentrationPolarization.total / this.total) * 100,
      irreversible: (this.irreversible.total / this.total) * 100
    };
  }

  getDetailedBreakdown() {
    return {
      membrane: {
        intrinsic: {
          value: this.membrane.intrinsic,
          percentage: (this.membrane.intrinsic / this.total) * 100,
          description: '膜本征阻力'
        },
        poreBlocking: {
          value: this.membrane.poreBlocking,
          percentage: (this.membrane.poreBlocking / this.total) * 100,
          description: '膜孔堵塞阻力'
        }
      },
      cakeLayer: {
        bySize: {
          colloidal: { value: this.cakeLayer.colloidal, description: '胶体颗粒 (<0.1μm)' },
          fineSilt: { value: this.cakeLayer.fineSilt, description: '细粉砂 (0.1-1μm)' },
          coarseSilt: { value: this.cakeLayer.coarseSilt, description: '粗粉砂 (1-10μm)' },
          fineSand: { value: this.cakeLayer.fineSand, description: '细砂 (10-100μm)' }
        },
        total: this.cakeLayer.total
      },
      concentrationPolarization: {
        boundaryLayer: this.concentrationPolarization.boundaryLayer,
        gelLayer: this.concentrationPolarization.gelLayer,
        total: this.concentrationPolarization.total
      },
      irreversible: {
        poreBlocking: this.irreversible.poreBlocking,
        chemicalAdsorption: this.irreversible.chemicalAdsorption,
        biofilm: this.irreversible.biofilm,
        total: this.irreversible.total
      },
      total: this.total
    };
  }

  reset() {
    this.membrane.poreBlocking = 0;
    this.membrane.adsorption = 0;
    this.cakeLayer = { colloidal: 0, fineSilt: 0, coarseSilt: 0, fineSand: 0, total: 0 };
    this.concentrationPolarization = { boundaryLayer: 0, gelLayer: 0, total: 0 };
    this.irreversible = { poreBlocking: 0, chemicalAdsorption: 0, biofilm: 0, total: 0 };
    this.total = R_M;
    this.distribution = { membrane: 100, cakeLayer: 0, concentrationPolarization: 0, irreversible: 0 };
  }
}

class FoulingKinetics {
  constructor(config) {
    this.config = config;
    this.psd = new ParticleSizeDistribution();
    this.resistanceStructure = new ResistanceStructure();
    
    this.cakeLayer = new FoulingLayer('cake', { area: config.area, isReversible: true });
    this.poreLayer = new FoulingLayer('pore', { 
      maxPores: 1000, 
      maxResistance: R_M * 2,
      isReversible: false 
    });
    
    this.rates = {
      deposition: 0,
      erosion: 0,
      poreBlocking: 0,
      net: 0
    };
    
    this.fiberResistances = new Array(MEMBRANE_FIBERS).fill(R_M);
  }

  calculateDepositionRate(flux, shearStress) {
    const normalizedFlux = flux / J0;
    const baseRate = normalizedFlux * 50e-9;
    const aerationEffect = 1 - K_AERATION * Math.min(this.config.aerationIntensity / 10, 1);
    
    return baseRate * aerationEffect;
  }

  calculateErosionRate(shearStress) {
    const criticalShear = 0.5;
    if (shearStress <= criticalShear) return 0;
    
    return K_SHEAR * (shearStress - criticalShear) * 30e-9;
  }

  calculateNetRate(deposition, erosion) {
    return deposition - erosion;
  }

  update(flux, aerationIntensity, shearStress, dt) {
    this.config.aerationIntensity = aerationIntensity;
    
    const depositionRate = this.calculateDepositionRate(flux, shearStress);
    const erosionRate = this.calculateErosionRate(shearStress);
    const netRate = this.calculateNetRate(depositionRate, erosionRate);
    
    this.rates.deposition = depositionRate;
    this.rates.erosion = erosionRate;
    this.rates.net = netRate;
    
    this.cakeLayer.thickness = Math.max(0, Math.min(
      this.cakeLayer.thickness + netRate * dt,
      MAX_CAKE_THICKNESS
    ));
    
    if (netRate > 0 && Math.random() < Math.abs(netRate) * dt * 100) {
      const diameter = this.psd.generateParticleDiameter();
      const classIndex = this.psd.addParticle(diameter, true);
      const particleClass = PARTICLE_SIZE_CLASSES[classIndex];
      
      const particle = {
        x: 0.4 + Math.random() * 0.2,
        y: 0.2 + Math.random() * 0.6,
        size: diameter,
        opacity: 0.3 + Math.random() * 0.7,
        age: 0,
        attached: shearStress < 0.5 || Math.random() > shearStress * 0.3,
        sizeClass: classIndex,
        alpha: particleClass.alpha
      };
      
      this.cakeLayer.addParticle(particle);
    }
    
    if (shearStress > 0.5 && this.cakeLayer.particles.length > 0) {
      const removeChance = (shearStress - 0.5) * dt * 2;
      this.cakeLayer.particles = this.cakeLayer.particles.filter(p => {
        return p.attached || Math.random() > removeChance;
      });
      this.cakeLayer.updateThickness();
      this.cakeLayer.updateResistance();
    }
    
    if (flux > IRREVERSIBLE_THRESHOLD) {
      const normalizedFlux = flux / J0;
      if (Math.random() < normalizedFlux * dt * 0.3) {
        const diameter = this.psd.generateParticleDiameter();
        const blockingProb = this.psd.calculatePoreBlockingProbability(diameter);
        
        if (Math.random() < blockingProb) {
          const classIndex = this.psd.addParticle(diameter, false);
          const poreParticle = {
            x: 0.4 + Math.random() * 0.2,
            y: 0.2 + Math.random() * 0.6,
            size: diameter,
            depth: Math.random(),
            age: 0,
            sizeClass: classIndex
          };
          
          this.poreLayer.addParticle(poreParticle);
          
          const incrementalResistance = R_IRREVERSIBLE_COEFFICIENT * 0.001 * (flux / J0);
          this.poreLayer.resistance = Math.min(
            this.poreLayer.resistance + incrementalResistance,
            R_M * 3
          );
        }
      }
    }
    
    this.cakeLayer.updateResistance();
    this.poreLayer.updateResistance();
    
    const R_cake = this.cakeLayer.resistance;
    const R_cp = this.calculateConcentrationPolarization(flux);
    const R_irr = this.poreLayer.resistance;
    
    this.resistanceStructure.update(R_cake, this.poreLayer.thickness * R_M, R_cp, R_irr);
    this.updateFiberResistances(R_cake, R_cp, R_irr);
    
    return {
      cakeResistance: R_cake,
      cpResistance: R_cp,
      irrResistance: R_irr,
      cakeThickness: this.cakeLayer.thickness,
      poreThickness: this.poreLayer.thickness
    };
  }

  calculateConcentrationPolarization(flux) {
    const normalizedFlux = flux / J0;
    return R_CP_COEFFICIENT * normalizedFlux * normalizedFlux;
  }

  updateFiberResistances(R_cake, R_cp, R_irr) {
    for (let i = 0; i < MEMBRANE_FIBERS; i++) {
      const variation = 0.8 + Math.random() * 0.4;
      const cakeVariation = 0.7 + Math.random() * 0.6;
      this.fiberResistances[i] = R_M + R_cake * cakeVariation + R_cp + R_irr * variation;
    }
  }

  clean(isChemical = false, dt = 0.1) {
    const physicalEfficiency = CLEANING_EFFICIENCY * dt * 0.5;
    const chemicalEfficiency = CHEMICAL_CLEANING_EFFICIENCY * dt * 0.1;
    
    this.cakeLayer.clean(physicalEfficiency, false);
    
    if (isChemical) {
      this.poreLayer.clean(chemicalEfficiency, true);
    }
    
    this.cakeLayer.updateResistance();
    this.poreLayer.updateResistance();
    
    return {
      cakeRemoved: this.cakeLayer.particles.length,
      poreRemoved: this.poreLayer.particles.length
    };
  }

  reset() {
    this.psd.reset();
    this.cakeLayer.reset();
    this.poreLayer.reset();
    this.resistanceStructure.reset();
    this.rates = { deposition: 0, erosion: 0, poreBlocking: 0, net: 0 };
    this.fiberResistances = new Array(MEMBRANE_FIBERS).fill(R_M);
  }

  getDetailedResistance() {
    return this.resistanceStructure.getDetailedBreakdown();
  }
}

class FoulingModel {
  constructor() {
    this.kinetics = new FoulingKinetics({
      area: 1.0,
      aerationIntensity: 5
    });
    this.reset();
  }

  reset() {
    this.time = 0;
    this.isCleaning = false;
    this.isChemicalCleaning = false;
    this.cleaningProgress = 0;
    this.kinetics.reset();
  }

  calculateResistances(flux, aerationIntensity, dt) {
    const shearStress = this.calculateShearStress(aerationIntensity);
    
    if (this.isCleaning || this.isChemicalCleaning) {
      const cleaningResult = this.kinetics.clean(this.isChemicalCleaning, dt);
      this.cleaningProgress += dt * 0.1;
      
      if (this.cleaningProgress >= 1) {
        this.stopCleaning();
      }
    } else {
      this.kinetics.update(flux, aerationIntensity, shearStress, dt);
      this.time += dt;
    }
    
    const R_total = this.kinetics.resistanceStructure.total;
    const TMP = flux * MU_WATER * R_total / 1000;
    
    return {
      transmembranePressure: TMP,
      totalResistance: R_total,
      membraneResistance: R_M,
      cakeResistance: this.kinetics.cakeLayer.resistance,
      concentrationPolarizationResistance: this.kinetics.calculateConcentrationPolarization(flux),
      irreversibleResistance: this.kinetics.poreLayer.resistance,
      cakeThickness: this.kinetics.cakeLayer.thickness,
      depositedParticles: this.kinetics.cakeLayer.particles.slice(),
      poreBlockedParticles: this.kinetics.poreLayer.particles.slice(),
      fiberResistances: this.kinetics.fiberResistances.slice(),
      resistanceDistribution: {
        membrane: R_M + this.kinetics.poreLayer.thickness * R_M,
        cake: this.kinetics.cakeLayer.resistance,
        concentrationPolarization: this.kinetics.calculateConcentrationPolarization(flux),
        irreversible: this.kinetics.poreLayer.resistance,
        total: R_total,
        membranePercent: this.kinetics.resistanceStructure.distribution.membrane,
        cakePercent: this.kinetics.resistanceStructure.distribution.cakeLayer,
        cpPercent: this.kinetics.resistanceStructure.distribution.concentrationPolarization,
        irreversiblePercent: this.kinetics.resistanceStructure.distribution.irreversible
      },
      detailedResistance: this.kinetics.getDetailedResistance(),
      shearStress: shearStress,
      depositionRate: this.kinetics.rates.deposition,
      erosionRate: this.kinetics.rates.erosion,
      netDepositionRate: this.kinetics.rates.net,
      particleSizeDistribution: this.kinetics.psd.getSummary()
    };
  }

  calculateShearStress(aerationIntensity) {
    const gasVelocity = aerationIntensity * 0.1;
    return 0.5 * 1.2 * gasVelocity * gasVelocity * 0.01;
  }

  startCleaning(isChemical = false) {
    if (!this.isCleaning && !this.isChemicalCleaning) {
      this.isCleaning = true;
      this.isChemicalCleaning = isChemical;
      this.cleaningProgress = 0;
    }
  }

  stopCleaning() {
    this.isCleaning = false;
    this.isChemicalCleaning = false;
    this.cleaningProgress = 0;
  }

  getState() {
    return {
      time: this.time,
      cakeThickness: this.kinetics.cakeLayer.thickness,
      irreversibleResistance: this.kinetics.poreLayer.resistance,
      depositedParticles: this.kinetics.cakeLayer.particles.slice(),
      poreBlockedParticles: this.kinetics.poreLayer.particles.slice(),
      isCleaning: this.isCleaning,
      isChemicalCleaning: this.isChemicalCleaning,
      cleaningProgress: this.cleaningProgress,
      fiberResistances: this.kinetics.fiberResistances.slice()
    };
  }

  getDiagnosticData() {
    return {
      resistanceBreakdown: this.kinetics.getDetailedResistance(),
      cakeThickness: this.kinetics.cakeLayer.thickness,
      poreBlockingRatio: this.kinetics.poreLayer.thickness,
      irreversibleRatio: this.kinetics.poreLayer.resistance > 0 
        ? (this.kinetics.poreLayer.resistance / (R_M + this.kinetics.poreLayer.resistance)) * 100 
        : 0,
      fiberResistances: this.kinetics.fiberResistances.slice(),
      particleCounts: {
        surfaceDeposited: this.kinetics.cakeLayer.particles.length,
        poreBlocked: this.kinetics.poreLayer.particles.length
      },
      particleSizeDistribution: this.kinetics.psd.getSummary(),
      cleaningStatus: {
        isCleaning: this.isCleaning,
        isChemicalCleaning: this.isChemicalCleaning,
        progress: this.cleaningProgress
      },
      kinetics: {
        rates: { ...this.kinetics.rates },
        cakeLayer: this.kinetics.cakeLayer.getDiagnostics(),
        poreLayer: this.kinetics.poreLayer.getDiagnostics()
      }
    };
  }
}

module.exports = {
  FoulingModel,
  FoulingKinetics,
  FoulingLayer,
  ParticleSizeDistribution,
  ResistanceStructure,
  constants: {
    MU_WATER,
    R_M,
    R_CAKE_COEFFICIENT,
    R_CP_COEFFICIENT,
    R_IRREVERSIBLE_COEFFICIENT,
    J0,
    K_AERATION,
    K_SHEAR,
    PARTICLE_DENSITY,
    POROSITY,
    MAX_CAKE_THICKNESS,
    CLEANING_EFFICIENCY,
    CHEMICAL_CLEANING_EFFICIENCY,
    IRREVERSIBLE_THRESHOLD,
    MEMBRANE_FIBERS,
    PARTICLE_SIZE_CLASSES,
    MEMBRANE_PORE_DIAMETER
  }
};
