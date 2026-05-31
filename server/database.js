const { DatabaseSync } = require('node:sqlite');
const path = require('path');

let db;

function initDatabase() {
  const dbPath = path.join(__dirname, '..', 'data', 'mbr.db');
  db = new DatabaseSync(dbPath);

  db.exec(`
    CREATE TABLE IF NOT EXISTS operation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      flux REAL NOT NULL,
      aeration_intensity REAL NOT NULL,
      transmembrane_pressure REAL,
      total_resistance REAL,
      membrane_resistance REAL,
      cake_resistance REAL,
      concentration_polarization_resistance REAL,
      irreversible_resistance REAL,
      cake_thickness REAL,
      shear_stress REAL,
      deposition_rate REAL,
      erosion_rate REAL,
      net_deposition_rate REAL,
      is_cleaning INTEGER DEFAULT 0,
      is_chemical_cleaning INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS fouling_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      flux REAL NOT NULL,
      aeration_intensity REAL NOT NULL,
      transmembrane_pressure REAL,
      total_resistance REAL,
      membrane_resistance REAL,
      cake_resistance REAL,
      concentration_polarization_resistance REAL,
      irreversible_resistance REAL,
      cake_thickness REAL,
      deposited_particles TEXT,
      pore_blocked_particles TEXT,
      resistance_distribution TEXT,
      detailed_resistance TEXT,
      fiber_resistances TEXT,
      shear_stress REAL,
      deposition_rate REAL,
      erosion_rate REAL,
      net_deposition_rate REAL,
      particle_size_distribution TEXT,
      simulation_time REAL,
      diagnostic_data TEXT
    );

    CREATE TABLE IF NOT EXISTS resistance_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      membrane_intrinsic REAL,
      membrane_pore_blocking REAL,
      cake_colloidal REAL,
      cake_fine_silt REAL,
      cake_coarse_silt REAL,
      cake_fine_sand REAL,
      cake_total REAL,
      cp_boundary_layer REAL,
      cp_gel_layer REAL,
      cp_total REAL,
      irr_pore_blocking REAL,
      irr_chemical_adsorption REAL,
      irr_biofilm REAL,
      irr_total REAL,
      total_resistance REAL,
      FOREIGN KEY (snapshot_id) REFERENCES fouling_snapshots(id)
    );
  `);

  console.log('数据库初始化完成');
}

function saveOperationLog(params) {
  const stmt = db.prepare(`
    INSERT INTO operation_logs 
    (flux, aeration_intensity, transmembrane_pressure, total_resistance,
     membrane_resistance, cake_resistance, concentration_polarization_resistance,
     irreversible_resistance, cake_thickness, shear_stress, 
     deposition_rate, erosion_rate, net_deposition_rate,
     is_cleaning, is_chemical_cleaning)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  
  const result = stmt.run(
    params.flux,
    params.aerationIntensity,
    params.transmembranePressure,
    params.totalResistance,
    params.membraneResistance,
    params.cakeResistance,
    params.concentrationPolarizationResistance,
    params.irreversibleResistance,
    params.cakeThickness,
    params.shearStress || 0,
    params.depositionRate || 0,
    params.erosionRate || 0,
    params.netDepositionRate || 0,
    params.isCleaning ? 1 : 0,
    params.isChemicalCleaning ? 1 : 0
  );
  
  return result.lastInsertRowid;
}

function saveFoulingSnapshot(snapshot) {
  const stmt = db.prepare(`
    INSERT INTO fouling_snapshots 
    (flux, aeration_intensity, transmembrane_pressure, total_resistance,
     membrane_resistance, cake_resistance, concentration_polarization_resistance,
     irreversible_resistance, cake_thickness, deposited_particles,
     pore_blocked_particles, resistance_distribution, detailed_resistance,
     fiber_resistances, shear_stress, deposition_rate, erosion_rate,
     net_deposition_rate, particle_size_distribution,
     simulation_time, diagnostic_data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  
  const result = stmt.run(
    snapshot.flux,
    snapshot.aerationIntensity,
    snapshot.transmembranePressure,
    snapshot.totalResistance,
    snapshot.membraneResistance,
    snapshot.cakeResistance,
    snapshot.concentrationPolarizationResistance,
    snapshot.irreversibleResistance,
    snapshot.cakeThickness,
    JSON.stringify(snapshot.depositedParticles),
    JSON.stringify(snapshot.poreBlockedParticles),
    JSON.stringify(snapshot.resistanceDistribution),
    JSON.stringify(snapshot.detailedResistance),
    JSON.stringify(snapshot.fiberResistances),
    snapshot.shearStress || 0,
    snapshot.depositionRate || 0,
    snapshot.erosionRate || 0,
    snapshot.netDepositionRate || 0,
    JSON.stringify(snapshot.particleSizeDistribution),
    snapshot.simulationTime,
    JSON.stringify(snapshot.diagnosticData)
  );
  
  const snapshotId = result.lastInsertRowid;
  
  if (snapshot.detailedResistance && snapshot.detailedResistance.cakeLayer) {
    saveResistanceHistory(snapshotId, snapshot.detailedResistance);
  }
  
  return snapshotId;
}

function saveResistanceHistory(snapshotId, detailedResistance) {
  const stmt = db.prepare(`
    INSERT INTO resistance_history 
    (snapshot_id, membrane_intrinsic, membrane_pore_blocking,
     cake_colloidal, cake_fine_silt, cake_coarse_silt, cake_fine_sand, cake_total,
     cp_boundary_layer, cp_gel_layer, cp_total,
     irr_pore_blocking, irr_chemical_adsorption, irr_biofilm, irr_total,
     total_resistance)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  
  stmt.run(
    snapshotId,
    detailedResistance.membrane?.intrinsic?.value || 0,
    detailedResistance.membrane?.poreBlocking?.value || 0,
    detailedResistance.cakeLayer?.bySize?.colloidal?.value || 0,
    detailedResistance.cakeLayer?.bySize?.fineSilt?.value || 0,
    detailedResistance.cakeLayer?.bySize?.coarseSilt?.value || 0,
    detailedResistance.cakeLayer?.bySize?.fineSand?.value || 0,
    detailedResistance.cakeLayer?.total || 0,
    detailedResistance.concentrationPolarization?.boundaryLayer || 0,
    detailedResistance.concentrationPolarization?.gelLayer || 0,
    detailedResistance.concentrationPolarization?.total || 0,
    detailedResistance.irreversible?.poreBlocking || 0,
    detailedResistance.irreversible?.chemicalAdsorption || 0,
    detailedResistance.irreversible?.biofilm || 0,
    detailedResistance.irreversible?.total || 0,
    detailedResistance.total || 0
  );
}

function getOperationLogs(limit = 100) {
  const stmt = db.prepare(`
    SELECT * FROM operation_logs 
    ORDER BY timestamp DESC 
    LIMIT ?
  `);
  return stmt.all(limit);
}

function getFoulingSnapshots(limit = 50) {
  const stmt = db.prepare(`
    SELECT * FROM fouling_snapshots 
    ORDER BY timestamp DESC 
    LIMIT ?
  `);
  const rows = stmt.all(limit);
  return rows.map(row => parseSnapshotRow(row));
}

function getFoulingSnapshotById(id) {
  const stmt = db.prepare(`
    SELECT * FROM fouling_snapshots WHERE id = ?
  `);
  const row = stmt.get(id);
  if (row) {
    return parseSnapshotRow(row);
  }
  return null;
}

function parseSnapshotRow(row) {
  return {
    ...row,
    deposited_particles: JSON.parse(row.deposited_particles || '[]'),
    pore_blocked_particles: JSON.parse(row.pore_blocked_particles || '[]'),
    resistance_distribution: JSON.parse(row.resistance_distribution || '{}'),
    detailed_resistance: JSON.parse(row.detailed_resistance || '{}'),
    fiber_resistances: JSON.parse(row.fiber_resistances || '[]'),
    particle_size_distribution: JSON.parse(row.particle_size_distribution || '[]'),
    diagnostic_data: JSON.parse(row.diagnostic_data || '{}')
  };
}

function getResistanceHistory(snapshotId) {
  const stmt = db.prepare(`
    SELECT * FROM resistance_history WHERE snapshot_id = ? ORDER BY timestamp DESC
  `);
  return stmt.all(snapshotId);
}

function getAllResistanceHistory(limit = 100) {
  const stmt = db.prepare(`
    SELECT rh.*, fs.flux, fs.aeration_intensity, fs.simulation_time
    FROM resistance_history rh
    JOIN fouling_snapshots fs ON rh.snapshot_id = fs.id
    ORDER BY rh.timestamp DESC
    LIMIT ?
  `);
  return stmt.all(limit);
}

module.exports = {
  initDatabase,
  saveOperationLog,
  saveFoulingSnapshot,
  getOperationLogs,
  getFoulingSnapshots,
  getFoulingSnapshotById,
  getResistanceHistory,
  getAllResistanceHistory
};
