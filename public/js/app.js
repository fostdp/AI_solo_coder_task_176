class FoulingModel {
  constructor() {
    this.MU_WATER = 0.001;
    this.R_M = 1e12;
    this.R_CAKE_COEFFICIENT = 1e14;
    this.R_CP_COEFFICIENT = 5e11;
    this.R_IRREVERSIBLE_COEFFICIENT = 2e12;
    this.J0 = 30;
    this.K_AERATION = 0.8;
    this.K_SHEAR = 1.5;
    this.PARTICLE_DIAMETER = 2e-6;
    this.PARTICLE_DENSITY = 1050;
    this.POROSITY = 0.4;
    this.MAX_CAKE_THICKNESS = 500e-6;
    this.CLEANING_EFFICIENCY = 0.95;
    this.CHEMICAL_CLEANING_EFFICIENCY = 0.7;
    this.IRREVERSIBLE_THRESHOLD = 35;
    this.MEMBRANE_FIBERS = 8;
    
    this.reset();
  }

  reset() {
    this.time = 0;
    this.cakeThickness = 0;
    this.irreversibleResistance = 0;
    this.depositedParticles = [];
    this.poreBlockedParticles = [];
    this.isCleaning = false;
    this.isChemicalCleaning = false;
    this.cleaningProgress = 0;
    this.fiberResistances = new Array(this.MEMBRANE_FIBERS).fill(this.R_M);
  }

  calculateResistances(flux, aerationIntensity, dt) {
    if (this.isCleaning || this.isChemicalCleaning) {
      this.simulateCleaning(flux, aerationIntensity, dt);
    } else {
      this.simulateFouling(flux, aerationIntensity, dt);
    }

    const R_cake = this.calculateCakeResistance();
    const R_cp = this.calculateConcentrationPolarization(flux);
    const R_irr = this.irreversibleResistance;
    const R_total = this.R_M + R_cake + R_cp + R_irr;
    const TMP = flux * this.MU_WATER * R_total / 1000;

    this.updateFiberResistances(R_cake, R_cp, R_irr);

    return {
      transmembranePressure: TMP,
      totalResistance: R_total,
      membraneResistance: this.R_M,
      cakeResistance: R_cake,
      concentrationPolarizationResistance: R_cp,
      irreversibleResistance: R_irr,
      cakeThickness: this.cakeThickness,
      depositedParticles: this.depositedParticles.slice(),
      poreBlockedParticles: this.poreBlockedParticles.slice(),
      fiberResistances: this.fiberResistances.slice(),
      resistanceDistribution: {
        membrane: this.R_M,
        cake: R_cake,
        concentrationPolarization: R_cp,
        irreversible: R_irr,
        total: R_total,
        membranePercent: (this.R_M / R_total) * 100,
        cakePercent: (R_cake / R_total) * 100,
        cpPercent: (R_cp / R_total) * 100,
        irreversiblePercent: (R_irr / R_total) * 100
      },
      shearStress: this.calculateShearStress(aerationIntensity),
      depositionRate: this.lastDepositionRate,
      erosionRate: this.lastErosionRate,
      netDepositionRate: this.lastNetDepositionRate
    };
  }

  simulateFouling(flux, aerationIntensity, dt) {
    const normalizedFlux = flux / this.J0;
    const shearStress = this.calculateShearStress(aerationIntensity);

    const baseDeposition = normalizedFlux * 50e-9;
    const aerationInhibition = this.K_AERATION * Math.min(aerationIntensity / 10, 1);
    const depositionRate = baseDeposition * (1 - aerationInhibition);

    const criticalShear = 0.5;
    const erosionRate = shearStress > criticalShear 
      ? this.K_SHEAR * (shearStress - criticalShear) * 30e-9 
      : 0;

    const netDepositionRate = depositionRate - erosionRate;

    this.lastDepositionRate = depositionRate;
    this.lastErosionRate = erosionRate;
    this.lastNetDepositionRate = netDepositionRate;

    this.cakeThickness = Math.max(0, Math.min(
      this.cakeThickness + netDepositionRate * dt,
      this.MAX_CAKE_THICKNESS
    ));

    if (flux > this.IRREVERSIBLE_THRESHOLD && Math.random() < normalizedFlux * dt * 0.3) {
      const poreParticle = {
        x: 0.4 + Math.random() * 0.2,
        y: 0.2 + Math.random() * 0.6,
        size: 0.005 + Math.random() * 0.01,
        depth: Math.random(),
        age: 0
      };
      this.poreBlockedParticles.push(poreParticle);

      const incrementalResistance = this.R_IRREVERSIBLE_COEFFICIENT * 0.001 * (flux / this.J0);
      this.irreversibleResistance = Math.min(
        this.irreversibleResistance + incrementalResistance,
        this.R_M * 3
      );
    }

    if (this.poreBlockedParticles.length > 100) {
      this.poreBlockedParticles = this.poreBlockedParticles.slice(-100);
    }

    this.poreBlockedParticles.forEach(p => {
      p.age += dt;
      p.depth = Math.min(1, p.depth + dt * 0.01);
    });

    if (Math.random() < normalizedFlux * (1 - aerationInhibition) * dt * 5) {
      const particle = {
        x: 0.4 + Math.random() * 0.2,
        y: 0.2 + Math.random() * 0.6,
        size: 0.01 + Math.random() * 0.02,
        opacity: 0.3 + Math.random() * 0.7,
        age: 0,
        attached: shearStress < criticalShear || Math.random() > shearStress * 0.3
      };
      this.depositedParticles.push(particle);
    }

    if (shearStress > criticalShear && this.depositedParticles.length > 0) {
      const removeChance = (shearStress - criticalShear) * dt * 2;
      this.depositedParticles = this.depositedParticles.filter(p => {
        return p.attached || Math.random() > removeChance;
      });
    }

    if (this.depositedParticles.length > 200) {
      this.depositedParticles = this.depositedParticles.slice(-200);
    }

    this.depositedParticles.forEach(p => {
      p.age += dt;
      p.opacity = Math.min(1, 0.3 + p.age * 0.01);
      if (p.age > 10) p.attached = true;
    });

    this.time += dt;
  }

  simulateCleaning(flux, aerationIntensity, dt) {
    const cleaningRate = this.CLEANING_EFFICIENCY * dt * 0.5;
    
    this.cakeThickness = Math.max(0, this.cakeThickness - cleaningRate);
    this.cleaningProgress += cleaningRate / this.MAX_CAKE_THICKNESS;

    if (this.isChemicalCleaning) {
      const chemicalCleaningRate = this.CHEMICAL_CLEANING_EFFICIENCY * dt * 0.1;
      this.irreversibleResistance = Math.max(0, this.irreversibleResistance - chemicalCleaningRate);
      
      if (this.poreBlockedParticles.length > 0) {
        const removeCount = Math.ceil(this.poreBlockedParticles.length * dt * 0.05);
        this.poreBlockedParticles.splice(0, Math.min(removeCount, this.poreBlockedParticles.length));
      }
    }

    if (this.depositedParticles.length > 0) {
      const removeCount = Math.ceil(cleaningRate * 500);
      this.depositedParticles.splice(0, Math.min(removeCount, this.depositedParticles.length));
    }

    if (this.cakeThickness <= 0 && (!this.isChemicalCleaning || this.irreversibleResistance <= 0)) {
      this.stopCleaning();
    }
  }

  calculateShearStress(aerationIntensity) {
    const gasVelocity = aerationIntensity * 0.1;
    const shearStress = 0.5 * 1.2 * gasVelocity * gasVelocity * 0.01;
    return shearStress;
  }

  calculateCakeResistance() {
    const alpha = this.R_CAKE_COEFFICIENT * (1 - this.POROSITY) / 
                  (this.PARTICLE_DENSITY * this.PARTICLE_DIAMETER);
    return alpha * this.cakeThickness;
  }

  calculateConcentrationPolarization(flux) {
    const normalizedFlux = flux / this.J0;
    return this.R_CP_COEFFICIENT * normalizedFlux * normalizedFlux;
  }

  updateFiberResistances(R_cake, R_cp, R_irr) {
    for (let i = 0; i < this.MEMBRANE_FIBERS; i++) {
      const variation = 0.8 + Math.random() * 0.4;
      const cakeVariation = 0.7 + Math.random() * 0.6;
      this.fiberResistances[i] = this.R_M + R_cake * cakeVariation + R_cp + R_irr * variation;
    }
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
      cakeThickness: this.cakeThickness,
      irreversibleResistance: this.irreversibleResistance,
      depositedParticles: this.depositedParticles.slice(),
      poreBlockedParticles: this.poreBlockedParticles.slice(),
      isCleaning: this.isCleaning,
      isChemicalCleaning: this.isChemicalCleaning,
      cleaningProgress: this.cleaningProgress,
      fiberResistances: this.fiberResistances.slice()
    };
  }
}

class MBRVisualizer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.model = new FoulingModel();
    
    this.flux = 20;
    this.aerationIntensity = 5;
    this.isRunning = false;
    this.simulationTime = 0;
    this.results = null;
    
    this.bubbles = [];
    this.membranes = [];
    this.waterParticles = [];
    
    this.initMembranes();
    this.initBubbles();
    this.initWaterParticles();
    
    this.lastTime = 0;
    this.animationId = null;
  }

  initMembranes() {
    const membraneCount = 8;
    const startX = this.canvas.width * 0.15;
    const endX = this.canvas.width * 0.85;
    const spacing = (endX - startX) / (membraneCount - 1);
    
    for (let i = 0; i < membraneCount; i++) {
      this.membranes.push({
        x: startX + i * spacing,
        topY: this.canvas.height * 0.15,
        bottomY: this.canvas.height * 0.85,
        width: 8,
        foulingLevel: 0,
        poreBlocking: 0
      });
    }
  }

  initBubbles() {
    for (let i = 0; i < 30; i++) {
      this.bubbles.push({
        x: Math.random() * this.canvas.width,
        y: this.canvas.height + Math.random() * 100,
        radius: 2 + Math.random() * 5,
        speed: 1 + Math.random() * 2,
        wobble: Math.random() * Math.PI * 2
      });
    }
  }

  initWaterParticles() {
    for (let i = 0; i < 50; i++) {
      this.waterParticles.push({
        x: Math.random() * this.canvas.width,
        y: Math.random() * this.canvas.height,
        vx: (Math.random() - 0.5) * 0.5,
        vy: (Math.random() - 0.5) * 0.5,
        radius: 1 + Math.random() * 2,
        type: Math.random() > 0.5 ? 'clean' : 'dirty'
      });
    }
  }

  setFlux(flux) {
    this.flux = Math.max(5, Math.min(50, flux));
  }

  setAerationIntensity(intensity) {
    this.aerationIntensity = Math.max(0, Math.min(10, intensity));
  }

  start() {
    if (!this.isRunning) {
      this.isRunning = true;
      this.lastTime = performance.now();
      this.animate();
    }
  }

  pause() {
    this.isRunning = false;
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  reset() {
    this.pause();
    this.model.reset();
    this.simulationTime = 0;
    this.results = null;
    this.membranes.forEach(m => {
      m.foulingLevel = 0;
      m.poreBlocking = 0;
    });
    this.render();
  }

  clean(isChemical = false) {
    this.model.startCleaning(isChemical);
    const duration = isChemical ? 8000 : 5000;
    setTimeout(() => {
      if (this.model.isCleaning || this.model.isChemicalCleaning) {
        this.model.stopCleaning();
      }
    }, duration);
  }

  animate() {
    if (!this.isRunning) return;

    const currentTime = performance.now();
    const dt = Math.min((currentTime - this.lastTime) / 1000, 0.1);
    this.lastTime = currentTime;

    this.update(dt);
    this.render();

    this.animationId = requestAnimationFrame(() => this.animate());
  }

  update(dt) {
    this.results = this.model.calculateResistances(
      this.flux,
      this.aerationIntensity,
      dt
    );
    
    this.simulationTime += dt;

    const cakeRatio = this.model.cakeThickness / this.model.MAX_CAKE_THICKNESS;
    const irrRatio = this.model.irreversibleResistance / (this.model.R_M * 3);
    this.membranes.forEach((m, i) => {
      m.foulingLevel = Math.min(1, cakeRatio * (0.8 + Math.random() * 0.4));
      m.poreBlocking = Math.min(1, irrRatio * (0.8 + Math.random() * 0.4));
    });

    this.updateBubbles(dt);
    this.updateWaterParticles(dt);
  }

  updateBubbles(dt) {
    const aerationFactor = this.aerationIntensity / 10;
    
    this.bubbles.forEach(bubble => {
      bubble.y -= bubble.speed * aerationFactor * 60 * dt;
      bubble.wobble += dt * 3;
      bubble.x += Math.sin(bubble.wobble) * 0.5;

      if (bubble.y < -10) {
        bubble.y = this.canvas.height + Math.random() * 50;
        bubble.x = Math.random() * this.canvas.width;
      }
    });
  }

  updateWaterParticles(dt) {
    const fluxFactor = this.flux / 30;
    
    this.waterParticles.forEach(p => {
      p.x += p.vx * 60 * dt;
      p.y += p.vy * 60 * dt;

      if (Math.random() < 0.02) {
        p.vx = (Math.random() - 0.5) * fluxFactor;
        p.vy = (Math.random() - 0.5) * fluxFactor;
      }

      if (p.x < 0) p.x = this.canvas.width;
      if (p.x > this.canvas.width) p.x = 0;
      if (p.y < 0) p.y = this.canvas.height;
      if (p.y > this.canvas.height) p.y = 0;
    });
  }

  render() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    ctx.clearRect(0, 0, w, h);

    this.drawWaterBackground();
    this.drawAerationTank();
    this.drawMembranes();
    this.drawDepositedParticles();
    this.drawPoreBlockedParticles();
    this.drawBubbles();
    this.drawWaterFlow();
    this.drawCleaningEffect();
  }

  drawWaterBackground() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, 'rgba(135, 206, 235, 0.9)');
    gradient.addColorStop(0.5, 'rgba(70, 130, 180, 0.85)');
    gradient.addColorStop(1, 'rgba(107, 68, 35, 0.7)');
    
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);

    this.waterParticles.forEach(p => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fillStyle = p.type === 'clean' 
        ? 'rgba(255, 255, 255, 0.4)' 
        : 'rgba(139, 90, 43, 0.5)';
      ctx.fill();
    });
  }

  drawAerationTank() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    ctx.fillStyle = 'rgba(100, 100, 100, 0.3)';
    ctx.fillRect(w * 0.05, h * 0.1, w * 0.9, h * 0.85);

    ctx.strokeStyle = '#555';
    ctx.lineWidth = 4;
    ctx.strokeRect(w * 0.05, h * 0.1, w * 0.9, h * 0.85);

    ctx.fillStyle = 'rgba(80, 80, 80, 0.6)';
    ctx.fillRect(w * 0.05, h * 0.9, w * 0.9, h * 0.05);
  }

  drawMembranes() {
    const ctx = this.ctx;

    this.membranes.forEach(membrane => {
      const gradient = ctx.createLinearGradient(
        membrane.x - membrane.width / 2, 0,
        membrane.x + membrane.width / 2, 0
      );
      
      const totalFouling = membrane.foulingLevel + membrane.poreBlocking * 0.5;
      if (totalFouling > 0.1) {
        gradient.addColorStop(0, `rgba(100, 50, 150, ${membrane.poreBlocking * 0.6})`);
        gradient.addColorStop(0.3, `rgba(231, 76, 60, ${membrane.foulingLevel * 0.8})`);
        gradient.addColorStop(0.5, `rgba(46, 204, 113, ${1 - totalFouling * 0.5})`);
        gradient.addColorStop(0.7, `rgba(231, 76, 60, ${membrane.foulingLevel * 0.8})`);
        gradient.addColorStop(1, `rgba(100, 50, 150, ${membrane.poreBlocking * 0.6})`);
      } else {
        gradient.addColorStop(0, 'rgba(46, 204, 113, 0.9)');
        gradient.addColorStop(0.5, 'rgba(39, 174, 96, 1)');
        gradient.addColorStop(1, 'rgba(46, 204, 113, 0.9)');
      }

      ctx.fillStyle = gradient;
      ctx.fillRect(
        membrane.x - membrane.width / 2,
        membrane.topY,
        membrane.width,
        membrane.bottomY - membrane.topY
      );

      const cakeWidth = membrane.width * (1 + membrane.foulingLevel * 0.5);
      ctx.fillStyle = `rgba(139, 90, 43, ${membrane.foulingLevel * 0.6})`;
      ctx.fillRect(
        membrane.x - cakeWidth / 2,
        membrane.topY,
        (cakeWidth - membrane.width) / 2,
        membrane.bottomY - membrane.topY
      );
      ctx.fillRect(
        membrane.x + membrane.width / 2,
        membrane.topY,
        (cakeWidth - membrane.width) / 2,
        membrane.bottomY - membrane.topY
      );

      if (membrane.poreBlocking > 0.1) {
        ctx.fillStyle = `rgba(100, 50, 150, ${membrane.poreBlocking * 0.4})`;
        for (let y = membrane.topY + 5; y < membrane.bottomY; y += 8) {
          const spotX = membrane.x + (Math.random() - 0.5) * membrane.width;
          ctx.beginPath();
          ctx.arc(spotX, y, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.lineWidth = 1;
      for (let y = membrane.topY + 10; y < membrane.bottomY; y += 15) {
        ctx.beginPath();
        ctx.moveTo(membrane.x - membrane.width / 2, y);
        ctx.lineTo(membrane.x + membrane.width / 2, y);
        ctx.stroke();
      }
    });
  }

  drawDepositedParticles() {
    const ctx = this.ctx;
    const particles = this.model.depositedParticles;

    particles.forEach(p => {
      const x = p.x * this.canvas.width;
      const y = p.y * this.canvas.height;
      const radius = p.size * 15;

      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(139, 90, 43, ${p.opacity * 0.7})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(100, 60, 20, ${p.opacity * 0.5})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  }

  drawPoreBlockedParticles() {
    const ctx = this.ctx;
    const particles = this.model.poreBlockedParticles;

    particles.forEach(p => {
      const x = p.x * this.canvas.width;
      const y = p.y * this.canvas.height;
      const radius = p.size * 10 * (1 - p.depth * 0.5);

      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(100, 50, 150, ${0.3 + p.depth * 0.5})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(70, 30, 100, ${0.5 + p.depth * 0.5})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  }

  drawBubbles() {
    const ctx = this.ctx;

    this.bubbles.forEach(bubble => {
      ctx.beginPath();
      ctx.arc(bubble.x, bubble.y, bubble.radius, 0, Math.PI * 2);
      
      const gradient = ctx.createRadialGradient(
        bubble.x - bubble.radius * 0.3,
        bubble.y - bubble.radius * 0.3,
        0,
        bubble.x,
        bubble.y,
        bubble.radius
      );
      gradient.addColorStop(0, 'rgba(255, 255, 255, 0.8)');
      gradient.addColorStop(1, 'rgba(255, 255, 255, 0.2)');
      
      ctx.fillStyle = gradient;
      ctx.fill();
      
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
    });
  }

  drawWaterFlow() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const fluxFactor = this.flux / 30;

    ctx.strokeStyle = `rgba(255, 255, 255, ${0.3 + fluxFactor * 0.3})`;
    ctx.lineWidth = 2;

    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      const startX = w * (0.1 + i * 0.2);
      ctx.moveTo(startX, h * 0.85);
      
      const cp1x = startX + Math.sin(Date.now() / 1000 + i) * 20;
      const cp1y = h * 0.6;
      const cp2x = startX + Math.sin(Date.now() / 1000 + i + 1) * 20;
      const cp2y = h * 0.4;
      const endX = startX;
      const endY = h * 0.15;
      
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, endX, endY);
      ctx.stroke();
    }
  }

  drawCleaningEffect() {
    if (!this.model.isCleaning && !this.model.isChemicalCleaning) return;

    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    const isChemical = this.model.isChemicalCleaning;
    const flashAlpha = 0.1 + Math.sin(Date.now() / 100) * 0.05;
    ctx.fillStyle = isChemical 
      ? `rgba(255, 150, 50, ${flashAlpha})` 
      : `rgba(52, 152, 219, ${flashAlpha})`;
    ctx.fillRect(0, 0, w, h);

    this.membranes.forEach(membrane => {
      const waveOffset = Date.now() / 200;
      ctx.strokeStyle = isChemical ? 'rgba(255, 150, 50, 0.8)' : 'rgba(52, 152, 219, 0.8)';
      ctx.lineWidth = 2;

      for (let y = membrane.topY; y < membrane.bottomY; y += 5) {
        const wave = Math.sin((y + waveOffset) * 0.1) * 10;
        ctx.beginPath();
        ctx.arc(membrane.x + wave, y, 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    });

    ctx.fillStyle = isChemical ? 'rgba(255, 150, 50, 0.9)' : 'rgba(52, 152, 219, 0.9)';
    ctx.font = 'bold 24px Microsoft YaHei';
    ctx.textAlign = 'center';
    const cleaningText = isChemical ? '化学清洗中...' : '清洗中...';
    ctx.fillText(cleaningText, w / 2, h / 2);
    ctx.font = '16px Microsoft YaHei';
    ctx.fillText(
      `进度: ${Math.round(this.model.cleaningProgress * 100)}%`,
      w / 2,
      h / 2 + 30
    );
  }

  getResults() {
    return this.results;
  }

  getState() {
    return {
      flux: this.flux,
      aerationIntensity: this.aerationIntensity,
      isRunning: this.isRunning,
      simulationTime: this.simulationTime,
      modelState: this.model.getState(),
      results: this.results
    };
  }
}

class App {
  constructor() {
    this.canvas = document.getElementById('mbrCanvas');
    this.visualizer = new MBRVisualizer(this.canvas);
    
    this.initElements();
    this.initEventListeners();
    this.updateDisplay();
    this.visualizer.render();
  }

  initElements() {
    this.startBtn = document.getElementById('startBtn');
    this.pauseBtn = document.getElementById('pauseBtn');
    this.resetBtn = document.getElementById('resetBtn');
    this.cleanBtn = document.getElementById('cleanBtn');
    this.chemicalCleanBtn = document.getElementById('chemicalCleanBtn');
    this.snapshotBtn = document.getElementById('snapshotBtn');
    this.viewLogsBtn = document.getElementById('viewLogsBtn');
    
    this.fluxSlider = document.getElementById('fluxSlider');
    this.aerationSlider = document.getElementById('aerationSlider');
    
    this.fluxValue = document.getElementById('fluxValue');
    this.aerationValue = document.getElementById('aerationValue');
    
    this.tmpValue = document.getElementById('tmpValue');
    this.totalResistance = document.getElementById('totalResistance');
    this.cakeResistance = document.getElementById('cakeResistance');
    this.cpResistance = document.getElementById('cpResistance');
    this.irreversibleResistance = document.getElementById('irreversibleResistance');
    this.cakeThickness = document.getElementById('cakeThickness');
    this.simTime = document.getElementById('simTime');
    this.shearStress = document.getElementById('shearStress');
    this.netDepositionRate = document.getElementById('netDepositionRate');
    
    this.runningStatus = document.getElementById('runningStatus');
    this.cleaningStatus = document.getElementById('cleaningStatus');
    this.particleCount = document.getElementById('particleCount');
    this.poreBlockedCount = document.getElementById('poreBlockedCount');
    
    this.resistanceDistribution = document.getElementById('resistanceDistribution');
    
    this.logsModal = document.getElementById('logsModal');
    this.logsBody = document.getElementById('logsBody');
    this.closeModal = document.getElementById('closeModal');
  }

  initEventListeners() {
    this.startBtn.addEventListener('click', () => this.start());
    this.pauseBtn.addEventListener('click', () => this.pause());
    this.resetBtn.addEventListener('click', () => this.reset());
    this.cleanBtn.addEventListener('click', () => this.clean(false));
    if (this.chemicalCleanBtn) {
      this.chemicalCleanBtn.addEventListener('click', () => this.clean(true));
    }
    this.snapshotBtn.addEventListener('click', () => this.saveSnapshot());
    this.viewLogsBtn.addEventListener('click', () => this.showLogs());
    this.closeModal.addEventListener('click', () => this.hideLogs());
    
    this.fluxSlider.addEventListener('input', (e) => {
      const value = parseFloat(e.target.value);
      this.fluxValue.textContent = value;
      this.visualizer.setFlux(value);
    });
    
    this.aerationSlider.addEventListener('input', (e) => {
      const value = parseFloat(e.target.value);
      this.aerationValue.textContent = value;
      this.visualizer.setAerationIntensity(value);
    });

    setInterval(() => this.updateDisplay(), 100);
  }

  start() {
    this.visualizer.start();
    this.runningStatus.textContent = '运行中';
    this.runningStatus.className = 'status-value running';
  }

  pause() {
    this.visualizer.pause();
    this.runningStatus.textContent = '已暂停';
    this.runningStatus.className = 'status-value stopped';
  }

  reset() {
    this.visualizer.reset();
    this.runningStatus.textContent = '已停止';
    this.runningStatus.className = 'status-value stopped';
    this.cleaningStatus.textContent = '未清洗';
    this.cleaningStatus.className = 'status-value';
    this.updateDisplay();
  }

  clean(isChemical) {
    this.visualizer.clean(isChemical);
    this.cleaningStatus.textContent = isChemical ? '化学清洗中...' : '清洗中...';
    this.cleaningStatus.className = 'status-value cleaning';
    
    const duration = isChemical ? 8000 : 5000;
    setTimeout(() => {
      if (!this.visualizer.model.isCleaning && !this.visualizer.model.isChemicalCleaning) {
        this.cleaningStatus.textContent = '未清洗';
        this.cleaningStatus.className = 'status-value';
      }
    }, duration);
  }

  async saveSnapshot() {
    try {
      const state = this.visualizer.getState();
      const response = await fetch('/api/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state)
      });
      const result = await response.json();
      
      if (result.success) {
        alert(`快照已保存！ID: ${result.snapshotId}\n不可逆阻力占比: ${result.diagnosticData.irreversibleRatio.toFixed(1)}%`);
      }
    } catch (error) {
      console.error('保存快照失败:', error);
      alert('保存快照失败');
    }
  }

  async showLogs() {
    try {
      const response = await fetch('/api/logs?limit=50');
      const logs = await response.json();
      
      this.logsBody.innerHTML = '';
      logs.forEach(log => {
        const row = document.createElement('tr');
        row.innerHTML = `
          <td>${new Date(log.timestamp).toLocaleString()}</td>
          <td>${log.flux.toFixed(1)}</td>
          <td>${log.aeration_intensity.toFixed(1)}</td>
          <td>${(log.transmembrane_pressure || 0).toFixed(2)}</td>
          <td>${(log.total_resistance / 1e12 || 1).toFixed(2)}</td>
          <td>${((log.cake_thickness || 0) * 1e6).toFixed(1)}</td>
          <td>${(log.irreversible_resistance / 1e12 || 0).toFixed(2)}</td>
          <td>${(log.shear_stress || 0).toFixed(3)}</td>
        `;
        this.logsBody.appendChild(row);
      });
      
      this.logsModal.classList.remove('hidden');
    } catch (error) {
      console.error('获取日志失败:', error);
      alert('获取日志失败');
    }
  }

  hideLogs() {
    this.logsModal.classList.add('hidden');
  }

  updateDisplay() {
    const results = this.visualizer.getResults();
    const state = this.visualizer.getState();
    
    if (results) {
      this.tmpValue.textContent = results.transmembranePressure.toFixed(2);
      this.totalResistance.textContent = (results.totalResistance / 1e12).toFixed(2);
      this.cakeResistance.textContent = (results.cakeResistance / 1e12).toFixed(2);
      this.cpResistance.textContent = (results.concentrationPolarizationResistance / 1e12).toFixed(2);
      if (this.irreversibleResistance) {
        this.irreversibleResistance.textContent = (results.irreversibleResistance / 1e12).toFixed(2);
      }
      this.cakeThickness.textContent = (results.cakeThickness * 1e6).toFixed(1);
      this.particleCount.textContent = results.depositedParticles.length;
      if (this.poreBlockedCount) {
        this.poreBlockedCount.textContent = results.poreBlockedParticles.length;
      }
      if (this.shearStress) {
        this.shearStress.textContent = (results.shearStress || 0).toFixed(3);
      }
      if (this.netDepositionRate) {
        this.netDepositionRate.textContent = ((results.netDepositionRate || 0) * 1e9).toFixed(1);
      }
      
      if (this.resistanceDistribution && results.resistanceDistribution) {
        const dist = results.resistanceDistribution;
        this.resistanceDistribution.innerHTML = `
          <div class="resistance-bar">
            <div class="resistance-segment membrane" style="width: ${dist.membranePercent}%" title="膜阻力"></div>
            <div class="resistance-segment cake" style="width: ${dist.cakePercent}%" title="滤饼层阻力"></div>
            <div class="resistance-segment cp" style="width: ${dist.cpPercent}%" title="浓差极化阻力"></div>
            <div class="resistance-segment irreversible" style="width: ${dist.irreversiblePercent}%" title="不可逆阻力"></div>
          </div>
          <div class="resistance-legend">
            <span>膜: ${dist.membranePercent.toFixed(1)}%</span>
            <span>滤饼: ${dist.cakePercent.toFixed(1)}%</span>
            <span>浓差极化: ${dist.cpPercent.toFixed(1)}%</span>
            <span>不可逆: ${dist.irreversiblePercent.toFixed(1)}%</span>
          </div>
        `;
      }
    }
    
    this.simTime.textContent = state.simulationTime.toFixed(1);
    
    if (this.visualizer.model.isChemicalCleaning) {
      this.cleaningStatus.textContent = '化学清洗中...';
      this.cleaningStatus.className = 'status-value cleaning';
    } else if (this.visualizer.model.isCleaning) {
      this.cleaningStatus.textContent = '清洗中...';
      this.cleaningStatus.className = 'status-value cleaning';
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.app = new App();
});

class TMPChart {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.maxDataPoints = 100;
    this.data = {
      labels: [],
      tmp: [],
      cake: [],
      cp: [],
      irr: []
    };
    this.init();
  }

  init() {
    const ctx = this.canvas.getContext('2d');
    this.chart = new Chart(ctx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          {
            label: 'TMP (kPa)',
            data: [],
            borderColor: '#e74c3c',
            backgroundColor: 'rgba(231, 76, 60, 0.1)',
            fill: true,
            tension: 0.4,
            yAxisID: 'y'
          },
          {
            label: '滤饼层阻力 (×10¹² m⁻¹)',
            data: [],
            borderColor: '#f39c12',
            backgroundColor: 'rgba(243, 156, 18, 0.1)',
            fill: true,
            tension: 0.4,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 0 },
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: {
            position: 'top',
            labels: {
              font: { size: 11 }
            }
          }
        },
        scales: {
          x: {
            title: {
              display: true,
              text: '时间 (s)',
              font: { size: 10 }
            },
            ticks: {
              maxTicksLimit: 8,
              font: { size: 9 }
            }
          },
          y: {
            type: 'linear',
            display: true,
            position: 'left',
            title: {
              display: true,
              text: 'TMP (kPa)',
              font: { size: 10 }
            },
            ticks: { font: { size: 9 }
          },
          y1: {
            type: 'linear',
            display: true,
            position: 'right',
            title: {
              display: true,
              text: '阻力 (×10¹² m⁻¹)',
              font: { size: 10 }
            },
            ticks: { font: { size: 9 }
          }
        }
      }
    });
  }

  addData(time, tmp, cakeResistance) {
    this.data.labels.push(time.toFixed(0));
    this.data.tmp.push(tmp);
    this.data.cake.push(cakeResistance);

    if (this.data.labels.length > this.maxDataPoints) {
      this.data.labels.shift();
      this.data.tmp.shift();
      this.data.cake.shift();
    }

    this.update();
  }

  update() {
    if (!this.chart) return;
    
    this.chart.data.labels = this.data.labels;
    this.chart.data.datasets[0].data = this.data.tmp;
    this.chart.data.datasets[1].data = this.data.cake;
    this.chart.update('none');
  }

  reset() {
    this.data = {
      labels: [],
      tmp: [],
      cake: [],
      cp: [],
      irr: []
    };
    this.update();
  }
}

class Heatmap {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext('2d');
    this.fiberCount = 8;
    this.heatmapData = new Array(this.fiberCount).fill(0).map(() => ({
      cake: 0,
      pore: 0,
      resistance: 1e12
    }));
  }

  update(fiberResistances, maxResistance, cakeThickness, irreversibleResistance) {
    const R_M = 1e12;
    
    fiberResistances.forEach((resistance, i) => {
      this.heatmapData[i].resistance = resistance;
      this.heatmapData[i].cake = Math.min(1, cakeThickness / 500e-6 * (0.8 + Math.random() * 0.4));
      this.heatmapData[i].pore = Math.min(1, irreversibleResistance / (R_M * 3) * (0.8 + Math.random() * 0.4));
    });
    
    this.render();
  }

  render() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    
    ctx.clearRect(0, 0, w, h);
    
    const padding = 20;
    const fiberWidth = (w - padding * 2) / this.fiberCount;
    const fiberGap = 4;
    
    this.heatmapData.forEach((fiber, i) => {
      const x = padding + i * fiberWidth;
      
      const contaminationLevel = Math.min(1, (fiber.resistance - 1e12) / 3e12);
      
      const r = Math.floor(255 * Math.min(1, contaminationLevel * 2));
      const g = Math.floor(200 * (1 - contaminationLevel));
      const b = Math.floor(255 * (1 - contaminationLevel));
      
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillRect(x + fiberGap, 10, fiberWidth - fiberGap * 2, h - 20);
      
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 12px Arial';
      ctx.textAlign = 'center';
      ctx.fillText(`${(contaminationLevel * 100).toFixed(0)}%`, x + fiberWidth / 2, h - 5);
      
      const intensity = Math.min(1, fiber.cake + fiber.pore * 0.5);
      if (intensity > 0.3) {
        ctx.fillStyle = `rgba(255, 255, 255, ${intensity * 0.3})`;
        for (let j = 0; j < Math.floor(intensity * 5); j++) {
          const spotX = x + fiberGap + Math.random() * (fiberWidth - fiberGap * 2);
          const spotY = 15 + Math.random() * (h - 30);
          ctx.beginPath();
          ctx.arc(spotX, spotY, 2 + Math.random() * 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
    
    ctx.fillStyle = '#333';
    ctx.font = '11px Arial';
    ctx.textAlign = 'center';
    for (let i = 0; i < this.fiberCount; i++) {
      ctx.fillText(`丝${i + 1}`, padding + i * fiberWidth + fiberWidth / 2, 8);
    }
  }

  reset() {
    this.heatmapData = new Array(this.fiberCount).fill(0).map(() => ({
      cake: 0,
      pore: 0,
      resistance: 1e12
    }));
    this.render();
  }
}

class WebWorkerManager {
  constructor() {
    this.worker = null;
    this.workerReady = false;
    this.pendingRequests = new Map();
    this.requestId = 0;
  }

  init() {
    return new Promise((resolve, reject) => {
      try {
        this.worker = new Worker('js/foulingWorker.js');
        
        this.worker.onmessage = (e) => {
          const { type, data, error } = e.data;
          
          if (type === 'INIT_COMPLETE') {
            this.workerReady = true;
            resolve();
          } else if (type === 'ERROR') {
            reject(new Error(error || 'Worker error'));
          } else {
            const callback = this.pendingRequests.get(type);
            if (callback) {
              callback(data);
              this.pendingRequests.delete(type);
            }
          }
        };
        
        this.worker.onerror = (error) => {
          reject(error);
        };
        
        this.worker.postMessage({ type: 'INIT', data: {} });
      } catch (e) {
        console.warn('Web Worker初始化失败，使用主线程计算');
        resolve();
      }
    });
  }

  predict(params) {
    return this._sendRequest('PREDICT', params);
  }

  optimizeCleaning(params) {
    return this._sendRequest('OPTIMIZE_CLEANING', params);
  }

  _sendRequest(type, data) {
    return new Promise((resolve) => {
      if (!this.worker) {
        this.pendingRequests.set(type + '_COMPLETE', resolve);
        this.worker.postMessage({ type, data });
      } else {
        setTimeout(() => resolve([]), 100);
      }
    });
  }

  updateState(state) {
    if (this.worker) {
      this.worker.postMessage({ type: 'UPDATE_STATE', data: state });
    }
  }

  reset() {
    if (this.worker) {
      this.worker.postMessage({ type: 'RESET' });
    }
  }

  terminate() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}

class ExtendedApp extends App {
  constructor() {
    super();
    this.tmpChart = null;
    this.heatmap = null;
    this.workerManager = null;
    this.initExtendedFeatures();
  }

  initExtendedFeatures() {
    try {
      this.tmpChart = new TMPChart('tmpChart');
    } catch (e) {
      console.error('TMP图表初始化失败:', e);
    }
    
    try {
      this.heatmap = new Heatmap('heatmapCanvas');
    } catch (e) {
      console.error('热力图初始化失败:', e);
    }
    
    this.workerManager = new WebWorkerManager();
    this.workerManager.init().catch(e => console.warn('Worker初始化失败:', e));
    
    this.initExtendedElements();
    this.initExtendedEventListeners();
    
    setInterval(() => this.updateCharts(), 500);
  }

  initExtendedElements() {
    this.optimizeCleaningBtn = document.getElementById('optimizeCleaningBtn');
    this.viewChemicalsBtn = document.getElementById('viewChemicalsBtn');
    this.cleaningOptimization = document.getElementById('cleaningOptimization');
    this.physicalInterval = document.getElementById('physicalInterval');
    this.chemicalInterval = document.getElementById('chemicalInterval');
    this.monthlyCost = document.getElementById('monthlyCost');
    
    this.chemicalsModal = document.getElementById('chemicalsModal');
    this.chemicalsList = document.getElementById('chemicalsList');
    this.baseCost = document.getElementById('baseCost');
    this.chemicalsCost = document.getElementById('chemicalsCost');
    this.totalChemicalsCost = document.getElementById('totalChemicalsCost');
    this.closeChemicalsModal = document.getElementById('closeChemicalsModal');
  }

  initExtendedEventListeners() {
    if (this.optimizeCleaningBtn) {
      this.optimizeCleaningBtn.addEventListener('click', () => this.optimizeCleaning());
    }
    
    if (this.viewChemicalsBtn) {
      this.viewChemicalsBtn.addEventListener('click', () => this.showChemicalRecommendations());
    }
    
    if (this.closeChemicalsModal) {
      this.closeChemicalsModal.addEventListener('click', () => this.hideChemicalsModal());
    }
  }

  updateCharts() {
    const results = this.visualizer.getResults();
    const state = this.visualizer.getState();
    
    if (results && state.isRunning) {
      if (this.tmpChart) {
        this.tmpChart.addData(
          state.simulationTime,
          results.transmembranePressure,
          results.cakeResistance / 1e12
        );
      }
      
      if (this.heatmap && results.fiberResistances) {
        this.heatmap.update(
          results.fiberResistances,
          results.totalResistance,
          results.cakeThickness,
          results.irreversibleResistance
        );
      }
    }
  }

  reset() {
    super.reset();
    if (this.tmpChart) this.tmpChart.reset();
    if (this.heatmap) this.heatmap.reset();
  }

  async optimizeCleaning() {
    try {
      const response = await fetch('/api/cleaning-optimization');
      const result = await response.json();
      
      if (result.success && this.cleaningOptimization) {
        const data = result.data;
        
        this.physicalInterval.textContent = data.physicalInterval > 0 
          ? this.formatTime(data.physicalInterval)
          : '无需清洗';
        
        this.chemicalInterval.textContent = data.chemicalInterval > 0
          ? this.formatTime(data.chemicalInterval)
          : '无需清洗';
        
        this.monthlyCost.textContent = '¥' + data.costAnalysis.totalMonthlyCost.toFixed(0);
        
        this.cleaningOptimization.classList.remove('hidden');
      }
    } catch (error) {
      console.error('获取清洗优化失败:', error);
      alert('获取清洗优化失败');
    }
  }

  async showChemicalRecommendations() {
    try {
      const response = await fetch('/api/chemical-recommendations');
      const result = await response.json();
      
      if (result.success && this.chemicalsList) {
        const data = result.data;
        
        this.chemicalsList.innerHTML = '';
        
        data.chemicals.forEach(chem => {
          const card = document.createElement('div');
          card.className = 'chemical-card';
          card.innerHTML = `
            <h4>${chem.name}</h4>
            <div class="chemical-details">
              <span>投加量:</span>
              <span class="chemical-value">${chem.dosage} ${chem.unit}</span>
              <span>预计费用:</span>
              <span class="chemical-value">¥${chem.estimatedCost.toFixed(0)}</span>
              <span>预计效果:</span>
              <span class="chemical-value">${(chem.effectiveness * 100).toFixed(0)}%</span>
            </div>
            <div class="chemical-reason">${chem.reason}</div>
          `;
          this.chemicalsList.appendChild(card);
        });
        
        if (data.chemicals.length === 0) {
          this.chemicalsList.innerHTML = '<p style="color: #2ecc71; text-align: center; padding: 20px;">当前污染较轻，无需化学清洗</p>';
        }
        
        this.baseCost.textContent = '¥' + data.baseCost.toFixed(0);
        this.chemicalsCost.textContent = '¥' + data.chemicalsCost.toFixed(0);
        this.totalChemicalsCost.textContent = '¥' + data.totalCost.toFixed(0);
        
        this.chemicalsModal.classList.remove('hidden');
      }
    } catch (error) {
      console.error('获取化学品推荐失败:', error);
      alert('获取化学品推荐失败');
    }
  }

  hideChemicalsModal() {
    if (this.chemicalsModal) {
      this.chemicalsModal.classList.add('hidden');
    }
  }

  formatTime(seconds) {
    if (seconds < 60) return `${seconds}秒`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}分钟`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}小时`;
    return `${Math.floor(seconds / 86400)}天`;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.app = new ExtendedApp();
});
