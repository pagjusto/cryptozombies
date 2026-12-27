import React, { useRef, useEffect, useState, useCallback } from 'react';
import { 
  GRID_COLS, 
  GRID_ROWS, 
  TILE_SIZE, 
  BLOCK_EMPTY, 
  BLOCK_BEDROCK, 
  BLOCK_ROCK, 
  BLOCK_ORE_COMMON, 
  BLOCK_ORE_CRYSTAL, 
  BLOCK_ORE_GOLD, 
  BLOCK_TREASURE, 
  BLOCK_ANCIENT_ALTAR,
  BLOCK_DEPOSIT_EMERALD,
  BLOCK_ZOMBIE,
  BLOCK_BOSS,
  MINER_CLASSES 
} from '../data/minersData';
import { recordDepositDamage, getValidDepositCells } from '../utils/individualMapEngine';
import { syncEnemiesWithMap, updateEnemies, drawEnemyCharacter, drawDyingEnemy } from '../utils/enemySystem';
import { CRYPTO_ZOMBIES_REWARDS } from '../data/cryptoZombiesEconomy';
import { 
  drawContinuousCaveFloor,
  drawSirenTower,
  drawDayNightOverlay,
  drawVectorCartoonRock, 
  drawMinerCharacter,
  drawArmorerCharacter,
  drawBossGreenFog,
  initCanyonMap,
  initCityMap
} from '../utils/renderGraphics';
import { drawMinecart, drawTunnelPortals, initMinecartSprite } from '../utils/minecartRenderer';
import { rockSpriteManager } from '../utils/rockSprites';
import { characterSpriteManager } from '../utils/characterSprites';
import { rollMiningGearDrop } from '../data/gearData';
import { sfx } from '../utils/sfx';
import { getHeroBaseCoinsPerHour } from '../data/cryptoZombiesConfig';
import MapCollisionEditorToolbar from './MapCollisionEditorToolbar';
import { 
  GRID_COLS as CITY_GRID_COLS,
  GRID_ROWS as CITY_GRID_ROWS,
  TILE_SIZE as CITY_TILE_SIZE,
  isCityBuilding, 
  isCityObstacle,
  SUB_GRID_SCALE,
  SUB_TILE_SIZE,
  SUB_GRID_COLS,
  SUB_GRID_ROWS,
  TOTAL_SUB_CELLS,
  isSubCellBlocked,
  setCustomObstacleCell,
  blockAllCustomObstacles,
  clearAllCustomObstacles,
  resetCustomObstacles,
  getActiveObstaclesCount,
  getSafeHeroSpawn, 
  SAFE_HERO_SPAWN_POINTS,
  isCanyonTrackOrTunnel, 
  isBaseCompound,
  isSpawnZoneCell,
  TACTICAL_ZONES,
  CORNER_SPAWN_POINTS,
  getShelterSpecialistPos,
  SHELTER_SPECIALISTS_CONFIG 
} from '../utils/cityMapGeometry';
import { 
  findNextHeroAction, 
  findNearestFreeHeroCell, 
  COMBAT_RANGE, 
  hasClearLineOfSight,
  getValidCombatPositionsAroundBoss 
} from '../utils/minerPathfinding';
import { getHeroById, getWeaponById, getDurabilityLossPerStrike } from '../data/heroRoster';

const BOSS_BATTLE_DURATION_MS = 5 * 60 * 1000;

// O fator 1.86x foi incorporado diretamente na taxa base dos atributos de cada raridade.
const MINING_PRODUCTION_MULTIPLIER = 1.0;

/**
 * Retorna todos os heróis sobreviventes que participaram da batalha contra o Boss
 * para suas posições originais de mineração pré-combate.
 * Substitutos retornam à posição da vaga de mineração que herdaram.
 * Impede retornos duplicados e restaura a atividade de mineração normalmente.
 */
function returnHeroesFromBossEvent(state, bossId, onMinersChange = null) {
  if (!state || !state.activeBossEvent) return;
  const event = state.activeBossEvent;
  if (event.returned) return;
  if (bossId && event.bossId && event.bossId !== bossId) return;

  event.returned = true;

  if (Array.isArray(state.miners)) {
    state.miners.forEach(miner => {
      // Apenas heróis ativos que estejam trabalhando e possuam posição original salva
      // Heróis feridos na enfermaria respeitam integralmente o fluxo de resgate médico da Dra. Íris
      if (miner.status === 'work' && event.savedPositions?.has(miner.id)) {
        const orig = event.savedPositions.get(miner.id);
        let returnX = orig.x;
        let returnY = orig.y;
        if (isCityBuilding(returnX, returnY) || isBaseCompound(returnX, returnY)) {
          const safePt = SAFE_HERO_SPAWN_POINTS.find(p => !isCityBuilding(p.x, p.y) && !isBaseCompound(p.x, p.y)) || { x: 6, y: 2 };
          returnX = safePt.x;
          returnY = safePt.y;
        }
        miner.x = returnX;
        miner.y = returnY;
        miner.visualX = returnX;
        miner.visualY = returnY;
        miner.activeMoveTarget = null;
        miner.moveCooldown = 0.2;
        miner.isMining = false;
        miner.lockedEnemyId = null;
        miner.swingTimer = 0;

        // Se havia um bloco alvo original que ainda exista e tenha vida, retoma-o
        if (orig.targetBlock) {
          const k = `${orig.targetBlock.x},${orig.targetBlock.y}`;
          const hasHp = state.hpMap && state.hpMap[k] !== undefined && state.hpMap[k] > 0;
          const bType = state.grid && state.grid[orig.targetBlock.y] ? state.grid[orig.targetBlock.y][orig.targetBlock.x] : BLOCK_EMPTY;
          if (hasHp && bType !== BLOCK_EMPTY && bType !== BLOCK_BEDROCK) {
            miner.targetBlock = { ...orig.targetBlock };
          } else {
            miner.targetBlock = null;
          }
        } else {
          miner.targetBlock = null;
        }

        if (state.floatTexts) {
          state.floatTexts.push({
            text: '↩️ RETORNO À MINERAÇÃO',
            x: orig.x * TILE_SIZE + TILE_SIZE / 2,
            y: orig.y * TILE_SIZE - 12,
            color: '#22c55e',
            opacity: 0.95,
            vy: -22
          });
        }
      }
    });

    if (typeof onMinersChange === 'function') {
      try {
        onMinersChange(state.miners.map(m => ({ ...m })));
      } catch (e) {}
    }
  }

  state.activeBossEvent = null;
}

// Configuração oficial dos leitos hospitalares da base médica por Nível do Abrigo (1: 5 leitos, 2: 10 leitos, 3: 15 leitos)
// Calibrado pixel a pixel sobre os novos mapas com leitos compactos (~60% do tamanho anterior)
export const BASE_HOSPITAL_BEDS_TIERS = {
  1: [
    { id: 1, x: 390, y: 379, angle: 0.86 },
    { id: 2, x: 435, y: 352, angle: 0.86 },
    { id: 3, x: 477, y: 327, angle: 0.86 },
    { id: 4, x: 515, y: 300, angle: 0.86 },
    { id: 5, x: 553, y: 277, angle: 0.86 }
  ],
  2: [
    { id: 1, x: 386, y: 379, angle: 0.86 },
    { id: 2, x: 431, y: 355, angle: 0.86 },
    { id: 3, x: 473, y: 330, angle: 0.86 },
    { id: 4, x: 516, y: 306, angle: 0.86 },
    { id: 5, x: 556, y: 283, angle: 0.86 },
    { id: 6, x: 478, y: 428, angle: 0.86 },
    { id: 7, x: 521, y: 406, angle: 0.86 },
    { id: 8, x: 562, y: 383, angle: 0.86 },
    { id: 9, x: 603, y: 361, angle: 0.86 },
    { id: 10, x: 645, y: 339, angle: 0.86 }
  ],
  3: [
    { id: 1, x: 393, y: 384, angle: 0.86 },
    { id: 2, x: 434, y: 360, angle: 0.86 },
    { id: 3, x: 475, y: 335, angle: 0.86 },
    { id: 4, x: 515, y: 310, angle: 0.86 },
    { id: 5, x: 555, y: 286, angle: 0.86 },
    { id: 6, x: 457, y: 424, angle: 0.86 },
    { id: 7, x: 501, y: 399, angle: 0.86 },
    { id: 8, x: 542, y: 374, angle: 0.86 },
    { id: 9, x: 582, y: 351, angle: 0.86 },
    { id: 10, x: 621, y: 327, angle: 0.86 },
    { id: 11, x: 532, y: 463, angle: 0.86 },
    { id: 12, x: 573, y: 439, angle: 0.86 },
    { id: 13, x: 612, y: 414, angle: 0.86 },
    { id: 14, x: 651, y: 390, angle: 0.86 },
    { id: 15, x: 689, y: 366, angle: 0.86 }
  ]
};

// Renderiza a Dra. Íris e os heróis internados em tratamento nos leitos do hospital
function drawBaseInfirmaryAndPatients(ctx, state, now) {
  ctx.save();
  const shelterLevel = state?.shelterLevel || 1;
  const irisPos = getShelterSpecialistPos(shelterLevel, 'iris');
  const armorerPos = getShelterSpecialistPos(shelterLevel, 'armorer');
  const beds = BASE_HOSPITAL_BEDS_TIERS[shelterLevel] || BASE_HOSPITAL_BEDS_TIERS[1];

  // 1. DRA. ÍRIS (MÉDICA CHEFE DO ABRIGO)
  // REGRA OFICIAL DO USUÁRIO: se a Dra. Íris não estiver ativa, NÃO aparece no abrigo
  const isIrisActive = Boolean(state?.isIrisActive);
  if (isIrisActive) {
    const ix = irisPos.x;
    const iy = irisPos.y;

    const irisMiner = {
      id: 'iris',
      heroId: 'iris',
      name: 'Dra. Íris',
      classId: 'medic',
      spriteIndex: 4,
      weaponId: 'medical-kit',
      rarity: 'common',
      status: 'stationed',
      isMining: false
    };

    // Renderiza a Dra. Íris com seu modelo oficial do catálogo e spritesheet (virada para os leitos)
    drawMinerCharacter(ctx, ix, iy, irisMiner, null, now, 0, -1, 4);

    // Emblema e Crachá Flutuante: "🩺 Dra. Íris"
    const bobY = Math.sin((now || 0) * 0.003) * 0.8;
    ctx.save();
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const badgeText = '🩺 Dra. Íris';
    const textWidth = ctx.measureText(badgeText).width;
    const badgeW = textWidth + 14;
    const badgeH = 17;
    const badgeX = ix - badgeW / 2;
    const badgeY = iy - 34 + bobY;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.beginPath();
    ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#e0f2fe';
    ctx.fillText(badgeText, ix, badgeY + badgeH / 2);
    ctx.restore();
  }

  // 2. HERÓIS EM RECUPERAÇÃO NOS LEITOS (m.status === 'house')
  const recoveringHeroes = (state.miners || []).filter(m => m.status === 'house');
  const bedScaleX = (CITY_GRID_COLS * CITY_TILE_SIZE) / 1140;
  const bedScaleY = (CITY_GRID_ROWS * CITY_TILE_SIZE) / 836;

  beds.forEach((bed, bedIdx) => {
    const patient = recoveringHeroes[bedIdx];
    if (!patient) return; // Leito vazio permanece com a arte do mapa

    const bx = Math.round(bed.x * bedScaleX);
    const by = Math.round(bed.y * bedScaleY);

    const maxHp = Number(patient.maxHealth) || 100;
    const curHp = Number(patient.currentHealth ?? maxHp * 0.05);
    const hpPct = Math.max(0, Math.min(100, Math.round((curHp / maxHp) * 100)));

    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(bed.angle - Math.PI / 2); // Alinha o próprio herói deitado ao longo do leito
    ctx.scale(0.82, 0.82);

    // Respiração suave do paciente deitado
    const breath = Math.sin((now || 0) * 0.0035 + bedIdx) * 0.8;

    // Renderiza o PRÓPRIO herói (spritesheet/modelo oficial do catálogo) deitado no leito
    // Deslocamento -11 no eixo Y local coloca a cabeça sobre o travesseiro da cama
    drawMinerCharacter(
      ctx,
      0,
      -11 + breath,
      { ...patient, status: 'house', isMining: false },
      null,
      now,
      0,
      1,
      bedIdx
    );

    ctx.restore();

    // Partículas de sono "zZ" subindo da cabeça
    const zCycle = ((now || 0) * 0.025 + bedIdx * 25) % 45;
    const zAlpha = Math.max(0, 1 - zCycle / 45);
    const headCanvasX = bx - Math.cos(bed.angle) * 22;
    const headCanvasY = by - Math.sin(bed.angle) * 22 - zCycle * 0.45;

    ctx.save();
    ctx.font = 'bold 9px monospace';
    ctx.fillStyle = `rgba(3, 105, 161, ${zAlpha * 0.8})`;
    ctx.fillText('zZ', headCanvasX - 3, headCanvasY + 1);
    ctx.fillStyle = `rgba(186, 230, 253, ${zAlpha})`;
    ctx.fillText('zZ', headCanvasX - 4, headCanvasY);
    ctx.restore();

    // Barra de Vida e Nome do Herói Acima do Leito
    const barW = 42;
    const barH = 5;
    const barX = bx - barW / 2;
    const barY = by - 34;

    // Fundo da barra
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.beginPath();
    ctx.roundRect(barX - 2, barY - 10, barW + 4, 18, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Nome do herói no leito
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    const heroName = (patient.name || patient.classId || `Herói ${bedIdx + 1}`).substring(0, 8);
    ctx.fillText(`${heroName} • L${bed.id}`, bx, barY - 4);

    // Trilho da barra
    ctx.fillStyle = '#334155';
    ctx.fillRect(barX, barY + 2, barW, barH);

    // Barra de progresso de recuperação verde luminosa
    const fillW = Math.max(1, Math.round((barW * hpPct) / 100));
    const hpGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    hpGrad.addColorStop(0, '#22c55e');
    hpGrad.addColorStop(1, '#86efac');
    ctx.fillStyle = hpGrad;
    ctx.fillRect(barX, barY + 2, fillW, barH);

    // Indicador sutil de "+PV"
    if (Math.sin((now || 0) * 0.005 + bedIdx) > 0.3) {
      ctx.font = 'bold 7px monospace';
      ctx.fillStyle = '#4ade80';
      ctx.fillText('+PV', barX + barW + 8, barY + 5);
    }
  });

  // 3. JOHN ARMEIRO (SALA DE ARMAS DO ABRIGO)
  // REGRA OFICIAL DO USUÁRIO: se o armeiro não estiver ativo, NÃO aparece no abrigo
  const isArmorerActive = Boolean(state?.isArmorerActive);
  if (isArmorerActive) {
    drawArmorerCharacter(ctx, armorerPos.x, armorerPos.y, now, true);
  }

  ctx.restore();
}

// Renderização top-down da base médica: leitos ocupados/vagos e pátio de reserva.
function drawBaseShelterVisual(ctx, house, miners, now) {
  if (!house || house.level < 1 || !house.slots) return;

  // Limites internos fixos do complexo central: não invade estradas nem terreno adjacente.
  const x = 4 * TILE_SIZE + 6;
  const y = 4 * TILE_SIZE + 6;
  const w = 7 * TILE_SIZE - 12;
  const h = 4 * TILE_SIZE - 12;
  const color = house.color || '#38bdf8';
  const inBeds = miners.filter(m => m.status === 'house').slice(0, house.slots);
  const waiting = miners.filter(m => m.status === 'waiting_house');
  const resting = miners.filter(m =>
    (m.status === 'reserve' || m.status === 'sleep') &&
    !m.injuredAwaitingRescue &&
    (Number(m.currentHealth ?? m.maxHealth ?? 100) / Number(m.maxHealth || 100)) * 100 > 5
  );

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  ctx.fillStyle = 'rgba(7, 16, 27, 0.94)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);

  const headerH = 28;
  const header = ctx.createLinearGradient(x, y, x + w, y + headerH);
  header.addColorStop(0, color + '55');
  header.addColorStop(1, 'rgba(15, 23, 42, 0.95)');
  ctx.fillStyle = header;
  ctx.fillRect(x + 2, y + 2, w - 4, headerH);

  ctx.font = 'bold 13px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('AMBULATÓRIO • NÍVEL ' + house.level, x + 10, y + 16);
  ctx.textAlign = 'right';
  ctx.fillStyle = color;
  ctx.fillText(inBeds.length + ' OCUPADOS • ' + Math.max(0, house.slots - inBeds.length) + ' LIVRES', x + w - 10, y + 16);

  // Leitos: os heróis em tratamento aparecem deitados, um por vaga ocupada.
  const bedStartX = x + 8;
  const bedStartY = y + headerH + 8;
  const bedW = 64;
  const bedH = 52;
  const gapX = 7;
  const bedAreaW = 5 * bedW + 4 * gapX;
  const rows = Math.ceil(house.slots / 5);
  const bedAreaH = h - headerH - 16;
  const rowStep = bedAreaH / rows;

  for (let i = 0; i < house.slots; i++) {
    const row = Math.floor(i / 5);
    const col = i % 5;
    const bx = bedStartX + col * (bedW + gapX);
    const by = bedStartY + row * rowStep + (rowStep - bedH) / 2;
    const patient = inBeds[i];

    ctx.fillStyle = patient ? 'rgba(30, 64, 91, 0.95)' : 'rgba(15, 23, 42, 0.86)';
    ctx.fillRect(bx, by, bedW, bedH);
    ctx.strokeStyle = patient ? '#60a5fa' : 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = patient ? 2 : 1.2;
    ctx.strokeRect(bx + 1, by + 1, bedW - 2, bedH - 2);

    ctx.fillStyle = patient ? 'rgba(96, 165, 250, 0.25)' : 'rgba(148, 163, 184, 0.12)';
    ctx.fillRect(bx + 5, by + 6, bedW - 10, bedH - 12);
    ctx.fillStyle = patient ? '#e2e8f0' : '#94a3b8';
    ctx.fillRect(bx + 7, by + 8, 13, 12);

    if (patient) {
      const cy = by + bedH / 2 + 1;
      ctx.fillStyle = '#f1c7a5';
      ctx.beginPath();
      ctx.ellipse(bx + 15, cy, 7, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = patient.color || '#38bdf8';
      ctx.fillRect(bx + 23, cy - 9, 12, 18);
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(bx + 34, cy - 12, 23, 24);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
      ctx.fillRect(bx + 37, cy - 9, 3, 18);
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText('PV ' + Math.round((Number(patient.currentHealth || 5) / Number(patient.maxHealth || 100)) * 100) + '%', bx + 45, by + bedH - 4);
    } else {
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('LEITO LIVRE', bx + bedW / 2, by + bedH - 7);
    }
  }

  // Pátio interno: todos os heróis saudáveis fora da mineração e todos os feridos na fila.
  // Os ícones são compactos para manter a representação dentro do mesmo quadrado da base.
  const patioX = bedStartX + bedAreaW + 12;
  const patioW = x + w - patioX - 8;
  const patioY = y + headerH + 6;
  const patioH = h - headerH - 12;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
  ctx.fillRect(patioX, patioY, patioW, patioH);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.strokeRect(patioX, patioY, patioW, patioH);

  const drawRoster = (heroes, label, startY, waitingList = false) => {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 9px monospace';
    ctx.fillStyle = waitingList ? '#fbbf24' : '#cbd5e1';
    ctx.fillText(label + ' • ' + heroes.length, patioX + 5, startY + 7);

    const cols = 4;
    const cellW = Math.max(28, (patioW - 8) / cols);
    const rowH = 23;
    const availableRows = Math.max(1, Math.floor((patioY + patioH - startY - 17) / rowH));
    const maxVisible = cols * availableRows;
    const visible = heroes.slice(0, maxVisible);

    visible.forEach((hero, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      const cx = patioX + 5 + col * cellW + cellW / 2;
      const cy = startY + 23 + row * rowH;
      // Fila usa contorno amarelo; reserva usa contorno azul discreto. Ambos ficam em pé.
      ctx.fillStyle = waitingList ? 'rgba(251, 191, 36, 0.18)' : 'rgba(56, 189, 248, 0.13)';
      ctx.fillRect(cx - 8, cy - 9, 16, 19);
      ctx.strokeStyle = waitingList ? '#fbbf24' : 'rgba(125, 211, 252, 0.65)';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - 8, cy - 9, 16, 19);
      ctx.fillStyle = '#f1c7a5';
      ctx.beginPath();
      ctx.arc(cx, cy - 4, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hero.color || (waitingList ? '#f59e0b' : '#22c55e');
      ctx.fillRect(cx - 4, cy, 8, 7);
    });

    const overflow = heroes.length - visible.length;
    if (overflow > 0) {
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = waitingList ? '#fbbf24' : '#cbd5e1';
      ctx.fillText('+' + overflow, patioX + patioW - 4, patioY + patioH - 7);
    }
    return startY + 23 + Math.ceil(Math.min(heroes.length, maxVisible) / cols) * rowH;
  };

  ctx.textAlign = 'center';
  ctx.font = 'bold 9px monospace';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText('PÁTIO INTERNO', patioX + patioW / 2, patioY + 9);

  // Dra. Íris é uma NPC fixa do ambulatório: desenhada dentro do pátio,
  // sem coordenadas de mapa nem rotina de movimentação.
  const doctorX = patioX + patioW / 2;
  const doctorY = patioY + 27;
  ctx.save();
  ctx.fillStyle = '#f1c7a5';
  ctx.beginPath();
  ctx.arc(doctorX, doctorY, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(doctorX - 4, doctorY + 4, 8, 9);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(doctorX - 1, doctorY + 5, 2, 7);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(doctorX - 2, doctorY + 7, 4, 2);
  ctx.font = 'bold 7px monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('DRA. ÍRIS', doctorX, doctorY + 20);
  ctx.restore();

  const rosterStart = patioY + 45;
  const reserveEnd = drawRoster(resting, 'RESERVA', rosterStart, false);
  if (waiting.length > 0) {
    const waitingStart = Math.min(reserveEnd + 2, patioY + patioH - 35);
    drawRoster(waiting, 'FILA DE LEITOS', waitingStart, true);
  } else if (resting.length === 0) {
    ctx.font = '8px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('SEM HERÓIS NA RESERVA', patioX + patioW / 2, patioY + 38);
  }

  ctx.restore();
}

/**
 * Renderiza a máscara visual de desenho de colisões sobre o mapa do jogo.
 * - Células bloqueadas: preenchimento e bordas vermelhas com marcador de barreira
 * - Células livres: grade discreta verde (opcional)
 * - Coordenadas (c, r) em cada célula (opcional)
 * - Destaque brilhante interativo na célula sob o cursor
 */
/**
 * RENDERIZADOR DA MÁSCARA INTERATIVA DE DESENHO DE BLOQUEIOS DO MAPA
 * 
 * REGRA DO USUÁRIO:
 * "faça quadradinhos menores, fica mais facil de enquadrar so oq precisa"
 * "coloque por todo o mapa os quadrados"
 * "quadrados bem menores"
 * 
 * - Grade de 60 colunas x 44 linhas de 19px por 19px cobrindo 100% de todo o mapa (1140x836)
 * - Quadradinhos bloqueados: preenchimento vermelho e bordas destacadas
 * - Quadradinhos livres: grade nítida de alta visibilidade sobre grama, terra e asfalto
 * - Linhas mestras a cada setor principal (76px = 4 quadradinhos)
 * - Pincel de tamanho configurável (19px, 38px, 76px)
 * - Destaque luminoso com etiqueta de coordenadas sob o cursor
 */
function drawCollisionEditorOverlay(ctx, logicalWidth, logicalHeight, showGrid, showCoordinates, hoverCell, activeTool, brushSize = 1) {
  ctx.save();

  // 1. Preenchimento e contorno individual de CADA quadradinho bloqueado (19px x 19px)
  // Cada quadradinho recebe borda própria para que a malha fina seja perfeitamente visível
  ctx.fillStyle = 'rgba(239, 68, 68, 0.42)';
  ctx.strokeStyle = 'rgba(239, 68, 68, 0.95)';
  ctx.lineWidth = 1;

  for (let sr = 0; sr < SUB_GRID_ROWS; sr++) {
    for (let sc = 0; sc < SUB_GRID_COLS; sc++) {
      if (isSubCellBlocked(sc, sr)) {
        const x = sc * SUB_TILE_SIZE;
        const y = sr * SUB_TILE_SIZE;
        ctx.fillRect(x + 0.5, y + 0.5, SUB_TILE_SIZE - 1, SUB_TILE_SIZE - 1);
        ctx.strokeRect(x + 0.5, y + 0.5, SUB_TILE_SIZE - 1, SUB_TILE_SIZE - 1);
      }
    }
  }

  // 2. Grade fina de altíssima visibilidade cobrindo 100% de TODO o mapa (60 colunas x 44 linhas = 2.640 quadradinhos)
  if (showGrid) {
    // Linha escura de contraste para legibilidade em grama clara e estradas
    ctx.beginPath();
    for (let sc = 0; sc <= SUB_GRID_COLS; sc++) {
      const x = sc * SUB_TILE_SIZE;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, logicalHeight);
    }
    for (let sr = 0; sr <= SUB_GRID_ROWS; sr++) {
      const y = sr * SUB_TILE_SIZE;
      ctx.moveTo(0, y);
      ctx.lineTo(logicalWidth, y);
    }
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Linhas finas brancas nítidas de 19px sobrepostas
    ctx.beginPath();
    for (let sc = 0; sc <= SUB_GRID_COLS; sc++) {
      const x = sc * SUB_TILE_SIZE;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, logicalHeight);
    }
    for (let sr = 0; sr <= SUB_GRID_ROWS; sr++) {
      const y = sr * SUB_TILE_SIZE;
      ctx.moveTo(0, y);
      ctx.lineTo(logicalWidth, y);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Linhas mestras de setor (a cada 4 quadradinhos) desenhadas discretamente em âmbar
    ctx.beginPath();
    for (let c = 0; c <= CITY_GRID_COLS; c++) {
      const x = c * CITY_TILE_SIZE;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, logicalHeight);
    }
    for (let r = 0; r <= CITY_GRID_ROWS; r++) {
      const y = r * CITY_TILE_SIZE;
      ctx.moveTo(0, y);
      ctx.lineTo(logicalWidth, y);
    }
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.lineWidth = 1.0;
    ctx.stroke();
  }

  // 3. Coordenadas de referência por setores cobrindo 100% de todo o mapa (0..18, 0..13)
  if (showCoordinates) {
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.shadowColor = '#000000';
    ctx.shadowBlur = 3;
    for (let r = 0; r < CITY_GRID_ROWS; r++) {
      for (let c = 0; c < CITY_GRID_COLS; c++) {
        const x = c * CITY_TILE_SIZE + 3;
        const y = r * CITY_TILE_SIZE + 3;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.fillText(`${c},${r}`, x, y);
      }
    }
    ctx.shadowBlur = 0;
  }

  // 4. Highlight interativo na célula e pincel sob o cursor do mouse (ou contorno do outdoor no modo 'billboard')
  if (activeTool === 'billboard') {
    const cfg = (typeof window !== 'undefined' && window.billboardConfig) || {};
    const bx = cfg.x ?? 512;
    const by = cfg.y ?? 32;
    const bw = cfg.width ?? 216;
    const bh = cfg.height ?? 122;

    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.setLineDash([]);

    const tagText = `🪧 Arraste o Outdoor (x: ${Math.round(bx)}, y: ${Math.round(by)})`;
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, sans-serif';
    const tagW = ctx.measureText(tagText).width + 16;
    const tagH = 22;
    const tagX = Math.max(6, Math.min(logicalWidth - tagW - 6, bx + bw / 2 - tagW / 2));
    const tagY = by >= 28 ? (by - 6) : (by + bh + 24);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
    ctx.beginPath();
    ctx.roundRect(tagX, tagY - tagH, tagW, tagH, 6);
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, tagX + tagW / 2, tagY - tagH / 2);
    ctx.restore();
  } else if (hoverCell && hoverCell.subCol >= 0 && hoverCell.subCol < SUB_GRID_COLS && hoverCell.subRow >= 0 && hoverCell.subRow < SUB_GRID_ROWS) {
    const sc = hoverCell.subCol;
    const sr = hoverCell.subRow;
    const size = Math.max(1, Math.min(8, Math.round(brushSize)));
    const hx = sc * SUB_TILE_SIZE;
    const hy = sr * SUB_TILE_SIZE;
    const hw = Math.min(size * SUB_TILE_SIZE, logicalWidth - hx);
    const hh = Math.min(size * SUB_TILE_SIZE, logicalHeight - hy);
    const isBlockMode = activeTool === 'block';

    ctx.save();
    ctx.fillStyle = isBlockMode ? 'rgba(239, 68, 68, 0.38)' : 'rgba(16, 185, 129, 0.38)';
    ctx.fillRect(hx, hy, hw, hh);

    ctx.strokeStyle = isBlockMode ? '#ef4444' : '#10b981';
    ctx.lineWidth = 2.0;
    ctx.shadowColor = isBlockMode ? '#ef4444' : '#10b981';
    ctx.shadowBlur = 8;
    ctx.strokeRect(hx + 0.5, hy + 0.5, hw - 1, hh - 1);
    ctx.shadowBlur = 0;

    // Etiqueta flutuante ao lado do cursor
    const brushLabel = size === 1 ? '19px' : (size === 2 ? '38px' : '76px');
    const tagText = `${isBlockMode ? '🟥 Bloquear' : '🟩 Liberar'} [${sc},${sr}] (${brushLabel})`;
    ctx.font = 'bold 11px -apple-system, BlinkMacSystemFont, sans-serif';
    const tagW = ctx.measureText(tagText).width + 16;
    const tagH = 22;
    const tagX = Math.max(6, Math.min(logicalWidth - tagW - 6, hx + hw / 2 - tagW / 2));
    const tagY = hy >= 28 ? (hy - 6) : (hy + hh + 24);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
    ctx.beginPath();
    ctx.roundRect(tagX, tagY - tagH, tagW, tagH, 6);
    ctx.fill();
    ctx.strokeStyle = isBlockMode ? '#ef4444' : '#10b981';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, tagX + tagW / 2, tagY - tagH / 2);

    ctx.restore();
  }

  ctx.restore();
}

function GameBoard({ 
  mine, 
  mapData, 
  miners, 
  playerId = 'player_default',
  onDepositBroken,
  onBossDefeated,
  onBossExpired,
  onMinersChange, 
  onCollectBcoin, 
  onRescueMiner, 
  onMapCleared,
  onStatsUpdate,
  onDropGear,
  onOpenArmorerHire,
  onOpenHouseModal,
  onSelectHero,
  isIrisActive = false,
  isArmorerActive = false,
  statsResetTrigger = 0,
  houseSlots = 5,
  recoverySpeedPct = 100,
  houseVisualTier = null,
  gameSpeed = 1,
  isCollisionEditorOpen = false,
  isFullPageMap = false,
  onToggleFullPage = null,
  collisionEditorTool = 'block',
  onSelectCollisionTool = null,
  collisionBrushSize = 1,
  onSelectBrushSize = null,
  showCollisionGrid = true,
  onToggleCollisionGrid = null,
  showCollisionCoordinates = true,
  onToggleCollisionCoordinates = null,
  onCloseCollisionEditor = null,
  onResetCollision = null,
  onCollisionUpdated = null,
  dayNightMode = 'auto'
}) {
  const canvasRef = useRef(null);
  const dayNightModeRef = useRef(dayNightMode);
  dayNightModeRef.current = dayNightMode;
  const mapDataRef = useRef(mapData);
  const lastPropMapDataRef = useRef(mapData);
  // Só sobrescreve mapDataRef quando a prop mapData realmente mudar (novo mapa/Boss),
  // nunca revertendo para o mapData antigo em re-renders de bcoin/HUD (o que fazia os 20 zumbis alternarem/piscarem entre 2 conjuntos!)
  if (mapData !== lastPropMapDataRef.current) {
    lastPropMapDataRef.current = mapData;
    mapDataRef.current = mapData;
  }
  const [spritesReady, setSpritesReady] = useState(false);
  const [toolbarDock, setToolbarDock] = useState('top');

  // Editor interativo de colisão e desenho de bloqueios no mapa
  const editorPropsRef = useRef({
    isCollisionEditorOpen,
    collisionEditorTool,
    collisionBrushSize,
    showCollisionGrid,
    showCollisionCoordinates,
    onCollisionUpdated
  });
  editorPropsRef.current = {
    isCollisionEditorOpen,
    collisionEditorTool,
    collisionBrushSize,
    showCollisionGrid,
    showCollisionCoordinates,
    onCollisionUpdated
  };

  const isPaintingRef = useRef(false);
  const paintActionRef = useRef(true);
  const lastPaintedCellRef = useRef(null);
  const hoverCellRef = useRef(null);
  
  // REGRA OFICIAL DO USUÁRIO: "quando aparecer o boss coloca um aviso na tela dizendo ALERTA BOSS PISCANDO UMAS 4 VEZES"
  const [bossAlert, setBossAlert] = useState(false);
  const [bossAlertKey, setBossAlertKey] = useState(0);
  const [bossRemainingSeconds, setBossRemainingSeconds] = useState(null);
  const lastAlertedBossIdRef = useRef(null);
  const alertTimeoutRef = useRef(null);

  const triggerBossAlert = useCallback((bossId) => {
    if (bossId && lastAlertedBossIdRef.current === bossId) return;
    if (bossId) lastAlertedBossIdRef.current = bossId;
    
    setBossAlertKey(k => k + 1);
    setBossAlert(true);
    try {
      sfx.playSirenWail?.();
    } catch (e) {}

    if (alertTimeoutRef.current) clearTimeout(alertTimeoutRef.current);
    alertTimeoutRef.current = setTimeout(() => {
      setBossAlert(false);
    }, 4600);
  }, []);

  useEffect(() => {
    return () => {
      if (alertTimeoutRef.current) clearTimeout(alertTimeoutRef.current);
    };
  }, []);

  // HUD do tempo restante do evento (5 minutos), baseado no snapshot persistido da batalha.
  useEffect(() => {
    const updateBossTimer = () => {
      const boss = mapData?.deposits?.find(d => (d.type === 'boss' || d.blockId === BLOCK_BOSS) && !d.isCompleted);
      if (!boss) {
        setBossRemainingSeconds(null);
        return;
      }
      let session = null;
      try {
        session = JSON.parse(localStorage.getItem(`cryptozombies_boss_snapshot_${playerId || 'player_default'}_${boss.id}`) || 'null');
      } catch (e) {}
      const startedAt = Date.parse(session?.startedAt || '');
      if (!Number.isFinite(startedAt)) {
        setBossRemainingSeconds(300);
        return;
      }
      setBossRemainingSeconds(Math.max(0, Math.ceil((BOSS_BATTLE_DURATION_MS - (Date.now() - startedAt)) / 1000)));
    };
    updateBossTimer();
    const timer = setInterval(updateBossTimer, 1000);
    return () => clearInterval(timer);
  }, [mapData, playerId]);

  const callbacksRef = useRef({});
  callbacksRef.current = {
    playerId,
    onDepositBroken,
    onBossDefeated,
    onBossExpired,
    onCollectBcoin,
    onRescueMiner,
    onMapCleared,
    onStatsUpdate,
    onDropGear,
    onMinersChange,
    onOpenArmorerHire,
    onOpenHouseModal,
    onSelectHero,
    onSelectCollisionTool,
    onSelectBrushSize,
    onToggleCollisionGrid,
    onToggleCollisionCoordinates,
    onCloseCollisionEditor,
    onResetCollision,
    onCollisionUpdated,
    isIrisActive: () => Boolean(isIrisActive),
    isArmorerActive: () => Boolean(isArmorerActive)
  };

  const resolveShelterLevel = (tier) => {
    if (typeof tier === 'number') return Math.max(1, Math.min(3, tier));
    if (tier?.level) return Math.max(1, Math.min(3, tier.level));
    if (tier?.slots >= 15) return 3;
    if (tier?.slots >= 10) return 2;
    return 1;
  };

  useEffect(() => {
    if (gameStateRef.current) {
      gameStateRef.current.isArmorerActive = Boolean(isArmorerActive);
      gameStateRef.current.isIrisActive = Boolean(isIrisActive);
      gameStateRef.current.shelterLevel = resolveShelterLevel(houseVisualTier);
    }
  }, [isArmorerActive, isIrisActive, houseVisualTier]);

  const houseConfigRef = useRef({ houseSlots, recoverySpeedPct });
  houseConfigRef.current = { houseSlots, recoverySpeedPct };
  const houseVisualRef = useRef(houseVisualTier);
  houseVisualRef.current = houseVisualTier;
  const initialHeroSpawnDoneRef = useRef(false);

  const gameStateRef = useRef({
    grid: mapData.grid,
    hpMap: mapData.hpMap,
    totalMapHp: Object.values(mapData.hpMap).reduce((a, b) => a + b, 0),
    minerStats: {},
    lastStatsEmit: 0,
    bossBattleSessions: {},
    activeBossEvent: null, // Sistema oficial de transporte e retorno dos heróis no evento Boss
    isIrisActive: Boolean(isIrisActive),
    isArmorerActive: Boolean(isArmorerActive),
    shelterLevel: resolveShelterLevel(houseVisualTier),
    miners: miners,
    floatTexts: [],
    particles: [],
    sparks: [],
    cart: {
      progress: 0,
      speed: 0.048,
      x: -60,
      delayTimer: 0
    },
    lastTime: performance.now()
  });

  const lastMapIdRef = useRef(mapData?.id);

  useEffect(() => {
    initCityMap();
    initCanyonMap();
    initMinecartSprite();
    rockSpriteManager.init(() => {
      characterSpriteManager.init(() => {
        setSpritesReady(true);
      });
    });
  }, []);

  useEffect(() => {
    if (!mapData || !mapData.grid) return;
    const currentKey = mapData.mapId || mapData.id;
    const isNewMap = !currentKey || currentKey !== lastMapIdRef.current || !gameStateRef.current.grid;

    if (isNewMap) {
      if (gameStateRef.current?.activeBossEvent) {
        returnHeroesFromBossEvent(gameStateRef.current, gameStateRef.current.activeBossEvent.bossId, callbacksRef.current?.onMinersChange);
      }
      lastMapIdRef.current = currentKey;
      gameStateRef.current.grid = mapData.grid.map(row => [...row]);
      gameStateRef.current.hpMap = { ...(mapData.hpMap || {}) };
      gameStateRef.current.totalMapHp = Object.values(mapData.hpMap || {}).reduce((a, b) => a + b, 0);
      gameStateRef.current.isMapClearing = false;
      gameStateRef.current.bossBattleSessions = {};
      gameStateRef.current.enemies = syncEnemiesWithMap([], mapData, gameStateRef.current.grid, gameStateRef.current.hpMap);
    } else {
      // Sincroniza ativamente a horda de 20 zumbis: injeta no grid e no hpMap qualquer criatura nova da horda
      const deposits = mapData.deposits || [];
      deposits.forEach(dep => {
        if (!dep.isCompleted && dep.r >= 0 && dep.r < GRID_ROWS && dep.c >= 0 && dep.c < GRID_COLS) {
          const cellKey = `${dep.c},${dep.r}`;
          if (gameStateRef.current.grid && gameStateRef.current.grid[dep.r][dep.c] === BLOCK_EMPTY) {
            gameStateRef.current.grid[dep.r][dep.c] = dep.blockId || BLOCK_ZOMBIE;
          }
          if (gameStateRef.current.hpMap && gameStateRef.current.hpMap[cellKey] === undefined) {
            gameStateRef.current.hpMap[cellKey] = dep.currentHp || 2;
          }
        }
      });
      gameStateRef.current.enemies = syncEnemiesWithMap(gameStateRef.current.enemies || [], mapData, gameStateRef.current.grid, gameStateRef.current.hpMap);
    }

    // REGRA OFICIAL DO USUÁRIO: "quando aparecer o boss coloca um aviso na tela dizendo ALERTA BOSS PISCANDO UMAS 4 VEZES"
    const activeBoss = mapData?.deposits?.find(
      dep => (dep.type === 'boss' || dep.blockId === BLOCK_BOSS) && !dep.isCompleted
    );
    if (activeBoss) {
      if (lastAlertedBossIdRef.current !== activeBoss.id) {
        triggerBossAlert(activeBoss.id);
      }
    } else {
      lastAlertedBossIdRef.current = null;
      if (gameStateRef.current?.activeBossEvent) {
        returnHeroesFromBossEvent(gameStateRef.current, gameStateRef.current.activeBossEvent.bossId, callbacksRef.current?.onMinersChange);
      }
    }
  }, [mapData, triggerBossAlert]);

  useEffect(() => {
    if (statsResetTrigger > 0) {
      gameStateRef.current.minerStats = {};
    }
  }, [statsResetTrigger]);

  useEffect(() => {
    const current = gameStateRef.current.miners;
    const isInitialSpawnPass = !initialHeroSpawnDoneRef.current;
    gameStateRef.current.miners = miners.map((m, idx) => {
      const existing = current.find(em => em.id === m.id);
      const isRelocated = Boolean(m.relocatedAt && (!existing || existing.relocatedAt !== m.relocatedAt));
      let initX = (!isRelocated && existing) ? existing.x : m.x;
      let initY = (!isRelocated && existing) ? existing.y : m.y;

      // Se a posição for inválida ou cair dentro de edifícios/muros da cidade ou da base militar, realoca para rua/grama aberta
      const insideBuilding = isCityBuilding(Math.round(initX), Math.round(initY)) || isBaseCompound(Math.round(initX), Math.round(initY));
      const outOfBounds = initX <= 0 || initX >= GRID_COLS - 1 || initY <= 0 || initY >= GRID_ROWS - 1;
      const outsideRespawnZone = isInitialSpawnPass && !isSpawnZoneCell(Math.round(initX), Math.round(initY));
      if (typeof initX !== 'number' || isNaN(initX) || insideBuilding || outOfBounds || outsideRespawnZone) {
        const safePt = getSafeHeroSpawn(idx);
        initX = safePt.x;
        initY = safePt.y;
      }

      if (existing && !isRelocated) {
        return { 
          ...m, 
          x: initX, 
          y: initY, 
          visualX: existing.visualX ?? initX,
          visualY: existing.visualY ?? initY,
          moveCooldown: existing.moveCooldown,
          isMining: existing.isMining,
          targetBlock: existing.targetBlock,
          swingTimer: existing.swingTimer,
          targetDir: existing.targetDir || 1
        };
      }
      if (isRelocated) {
        gameStateRef.current.floatTexts.push({
          text: '📍 REALOCADO',
          x: initX * CITY_TILE_SIZE + CITY_TILE_SIZE / 2,
          y: initY * CITY_TILE_SIZE - 8,
          color: '#38bdf8',
          life: 1.4,
          maxLife: 1.4
        });
      }
      return { 
        ...m, 
        x: initX,
        y: initY,
        visualX: initX,
        visualY: initY,
        moveCooldown: 0, 
        isMining: false, 
        targetBlock: null, 
        swingTimer: 0, 
        targetDir: 1 
      };
    });
    if (miners.length > 0) initialHeroSpawnDoneRef.current = true;
  }, [miners, mine]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });

    // Resolução nativa 1444x1064 (dpr=1) reduz em até 2.25x os pixels rasterizados por frame sem perda perceptível
    const dpr = 1;
    const logicalWidth = CITY_GRID_COLS * CITY_TILE_SIZE; // 19 * 76 = 1444 (cobre 100% do mapa)
    const logicalHeight = CITY_GRID_ROWS * CITY_TILE_SIZE; // 14 * 76 = 1064 (cobre 100% do mapa)

    canvas.width = logicalWidth * dpr;
    canvas.height = logicalHeight * dpr;
    canvas.style.maxWidth = '100%';
    canvas.style.maxHeight = 'calc(100vh - 24px)';
    canvas.style.width = 'auto';
    canvas.style.height = 'auto';
    canvas.style.aspectRatio = `${logicalWidth} / ${logicalHeight}`;

    let animationId;

    const gameLoop = (now) => {
      try {
        const state = gameStateRef.current;
      const rawDt = (now - state.lastTime) / 1000;
      state.lastTime = now;
      const dt = Math.min(rawDt, 0.1) * gameSpeed;
      const isCanyon = (mine?.id === 'canyon' || !mine?.id);

      // Atualiza movimentação de caminhada e combate dos Zumbis e Boss
      const currentMapData = mapDataRef.current;
      if (currentMapData) {
        // Só ressincroniza a lista de inimigos quando o mapa mudar (nunca periodicamente no meio do combate)
        if (!state.enemies || state.enemies.length === 0 || state._lastSyncedMapRef !== currentMapData) {
          state._lastSyncedMapRef = currentMapData;
          state.enemies = syncEnemiesWithMap(state.enemies || [], currentMapData, state.grid, state.hpMap);
          // Regra Oficial do Usuário: Zumbis NUNCA podem invadir ou permanecer na área da base militar
          state.enemies = state.enemies.filter(e => {
            if (isBaseCompound(Math.round(e.gx), Math.round(e.gy))) {
              const k = `${Math.round(e.gx)},${Math.round(e.gy)}`;
              delete state.hpMap[k];
              if (state.grid[Math.round(e.gy)]) {
                state.grid[Math.round(e.gy)][Math.round(e.gx)] = BLOCK_EMPTY;
              }
              return false;
            }
            return true;
          });
        }
        updateEnemies(state.enemies, state, dt, now, isCanyon);

        // ====================================================================
        // SISTEMA OFICIAL DE TRANSPORTE AUTOMÁTICO E COMBATE DO EVENTO BOSS
        // ====================================================================
        const activeBossEnemy = state.enemies?.find(e => (e.type === 'boss' || e.blockId === BLOCK_BOSS) && (e.hp === undefined || e.hp > 0));

        if (activeBossEnemy) {
          // Se for o nascimento do Boss ou mudança de Boss:
          if (!state.activeBossEvent || state.activeBossEvent.bossId !== activeBossEnemy.id) {
            // Se havia um evento anterior pendente sem retorno, garante o retorno antes de iniciar o novo
            if (state.activeBossEvent && !state.activeBossEvent.returned) {
              returnHeroesFromBossEvent(state, state.activeBossEvent.bossId, callbacksRef.current?.onMinersChange);
            }

            // 1. Ao nascer o Boss: identificar todos os heróis que estiverem efetivamente minerando
            // Regra: "Não transportar heróis que já estejam na enfermaria, em recuperação ou na reserva"
            const activeWorkingHeroes = (state.miners || []).filter(m => {
              const maxHealth = Number(m.maxHealth) > 0 ? Number(m.maxHealth) : 100;
              const curHealth = Number.isFinite(Number(m.currentHealth)) ? Number(m.currentHealth) : maxHealth;
              const isInjured = m.status === 'injured' || m.injuredAwaitingRescue || (curHealth / maxHealth) * 100 <= 5;
              return m.status === 'work' && !isInjured;
            });

            // 2. Salvar a posição exata de cada herói ANTES de qualquer movimentação
            const savedPositions = new Map();
            activeWorkingHeroes.forEach(m => {
              savedPositions.set(m.id, {
                x: m.x,
                y: m.y,
                targetBlock: m.targetBlock ? { ...m.targetBlock } : null
              });
            });

            state.activeBossEvent = {
              bossId: activeBossEnemy.id,
              bossX: activeBossEnemy.gx,
              bossY: activeBossEnemy.gy,
              savedPositions,
              vacantOriginalPositions: [],
              returned: false
            };

            // 3. Transportar automaticamente todos esses heróis para uma região próxima ao Boss
            const combatPositions = getValidCombatPositionsAroundBoss(
              activeBossEnemy.gx,
              activeBossEnemy.gy,
              activeWorkingHeroes.length,
              state.grid,
              []
            );

            activeWorkingHeroes.forEach((miner, idx) => {
              const combatPos = combatPositions[idx] || { x: activeBossEnemy.gx, y: activeBossEnemy.gy };
              miner.x = combatPos.x;
              miner.y = combatPos.y;
              miner.visualX = combatPos.x;
              miner.visualY = combatPos.y;
              miner.activeMoveTarget = null;
              miner.moveCooldown = 0.2;
              miner.isMining = true;
              miner.targetBlock = { x: activeBossEnemy.gx, y: activeBossEnemy.gy };
              miner.lockedEnemyId = activeBossEnemy.id;
              miner.targetDir = activeBossEnemy.gx < combatPos.x ? -1 : 1;
              miner.swingTimer = 0.4;
            });

            state.floatTexts.push({
              text: '⚡ RALLY BOSS: TRANSPORTE TÁTICO!',
              x: activeBossEnemy.gx * TILE_SIZE + TILE_SIZE / 2,
              y: activeBossEnemy.gy * TILE_SIZE - 20,
              color: '#facc15',
              opacity: 1.0,
              vy: -25
            });
          }
        } else if (state.activeBossEvent && !state.activeBossEvent.returned) {
          // Boss não está mais no campo de batalha (removido, expirado ou cancelado)
          // Regra 4: "Se o evento terminar sem derrotar o Boss... Nenhum herói deve ficar preso na região do Boss"
          returnHeroesFromBossEvent(state, state.activeBossEvent.bossId, callbacksRef.current?.onMinersChange);
        }

        // Registra uma única fotografia imutável da equipe que iniciou este Boss.
        const activeBossForSession = state.enemies?.find(e => e.type === 'boss' && (e.hp === undefined || e.hp > 0));
        if (activeBossForSession && !state.bossBattleSessions?.[activeBossForSession.id]) {
          const sessionKey = `cryptozombies_boss_snapshot_${callbacksRef.current.playerId || 'player_default'}_${activeBossForSession.id}`;
          let savedSession = null;
          try {
            const rawSession = localStorage.getItem(sessionKey);
            if (rawSession) savedSession = JSON.parse(rawSession);
          } catch (e) {}

          const initialParticipants = Array.isArray(savedSession?.participants)
            ? savedSession.participants
            : state.miners
                .filter(m => {
                  const maxHealth = m.maxHealth || 100;
                  const currentHealth = m.currentHealth ?? maxHealth;
                  return m.status === 'work' && (currentHealth / maxHealth) * 100 > 5;
                })
                .map(m => ({ ...m }));
          const startedAt = savedSession?.startedAt || new Date().toISOString();
          state.bossBattleSessions = state.bossBattleSessions || {};
          state.bossBattleSessions[activeBossForSession.id] = {
            bossId: activeBossForSession.id,
            sessionKey,
            startedAt,
            participants: initialParticipants
          };
          if (!savedSession) {
            try {
              localStorage.setItem(sessionKey, JSON.stringify({ bossId: activeBossForSession.id, startedAt, participants: initialParticipants }));
            } catch (e) {}
          }
        }

        // Evento oficial do Boss: duração máxima de 5 minutos desde o snapshot inicial.
        if (activeBossForSession) {
          const bossSession = state.bossBattleSessions?.[activeBossForSession.id];
          const startedAtMs = Date.parse(bossSession?.startedAt || '');
          if (bossSession && !bossSession.expired && Number.isFinite(startedAtMs) &&
              Date.now() - startedAtMs >= BOSS_BATTLE_DURATION_MS) {
            bossSession.expired = true;
            // Retorno automático dos heróis caso expire por tempo
            returnHeroesFromBossEvent(state, activeBossForSession.id, callbacksRef.current?.onMinersChange);
            callbacksRef.current.onBossExpired?.({
              bossId: activeBossForSession.id,
              startedAt: bossSession.startedAt,
              participants: bossSession.participants
            });
          }
        }
      }

      // 1. ATUALIZAR MINERADORES

      // Função auxiliar para quebrar bloco e conceder recompensa BCOIN
      const breakBlockAt = (bx, by, bType, hitter) => {
        const cKey = `${bx},${by}`;
        delete state.hpMap[cKey];
        state.grid[by][bx] = BLOCK_EMPTY;

        // Procura se havia um inimigo (Zumbi ou Boss) correspondente nesta célula (prioriza o alvo travado do herói)
        const defeatedEnemy = (hitter?.lockedEnemyId && state.enemies?.find(e => e.id === hitter.lockedEnemyId))
          || state.enemies?.find(e => Math.round(e.gx) === bx && Math.round(e.gy) === by);

        // Notifica todos os mineradores que estavam atacando este zumbi para liberarem o alvo e a trava
        state.miners.forEach(m => {
          if ((m.targetBlock && m.targetBlock.x === bx && m.targetBlock.y === by) || (m.lockedEnemyId && defeatedEnemy && m.lockedEnemyId === defeatedEnemy.id)) {
            m.isMining = false;
            m.targetBlock = null;
            m.lockedEnemyId = null;
            m.swingTimer = 0;
            m.moveCooldown = 0; // Libera movimento imediato para o próximo zumbi
          }
        });

        // Notifica e remove o inimigo (Zumbi ou Boss) correspondente
        if (state.enemies) {
          const eIdx = defeatedEnemy
            ? state.enemies.findIndex(e => e.id === defeatedEnemy.id)
            : state.enemies.findIndex(e => Math.round(e.gx) === bx && Math.round(e.gy) === by);
          if (eIdx !== -1) {
            const defeated = state.enemies[eIdx];
            state.enemies.splice(eIdx, 1);
            const isBoss = defeated.type === 'boss';

            // Registra animação de abate: zumbi/boss cai deitado no chão e desaparece lentamente
            state.dyingEnemies = state.dyingEnemies || [];
            state.dyingEnemies.push({
              type: defeated.type,
              visualX: defeated.visualX ?? defeated.gx,
              visualY: defeated.visualY ?? defeated.gy,
              facingDir: defeated.facingDir || 1,
              elapsed: 0,
              fallDuration: isBoss ? 0.45 : 0.28,
              holdDuration: isBoss ? 1.1 : 0.65,
              fadeDuration: isBoss ? 1.0 : 0.75,
              fallDir: (defeated.facingDir === -1 ? 1 : -1)
            });
            if (state.dyingEnemies.length > 24) state.dyingEnemies.shift();

            // Efeito limpo de abate (removidas as partículas verdes artificiais antigas)
            if (isBoss) {
              sfx.playChestOpen?.();

              // REGRA OFICIAL: Quando o Boss morrer, todos os heróis retornam automaticamente às posições originais de mineração
              returnHeroesFromBossEvent(state, defeated.id, callbacksRef.current?.onMinersChange);

              // O sorteio usa somente os participantes registrados no início e vivos na derrota.
              const battleSession = state.bossBattleSessions?.[defeated.id];
              if (battleSession) {
                const currentMinersById = new Map(state.miners.map(m => [m.id, m]));
                // Heróis não morrem: todos os integrantes do snapshot inicial participam,
                // mesmo feridos, no ambulatório ou ausentes da formação atual após substituição.
                const eligibleInitialParticipants = battleSession.participants.map(initialMiner => {
                  const currentMiner = currentMinersById.get(initialMiner.id);
                  return {
                    ...initialMiner,
                    currentHealth: currentMiner?.currentHealth ?? initialMiner.currentHealth ?? initialMiner.maxHealth ?? 100,
                    status: currentMiner?.status ?? initialMiner.status,
                    bossSnapshotParticipant: true
                  };
                });

                callbacksRef.current.onBossDefeated?.({
                  bossId: defeated.id,
                  startedAt: battleSession.startedAt,
                  participants: eligibleInitialParticipants
                });
                try {
                  if (battleSession.sessionKey) localStorage.removeItem(battleSession.sessionKey);
                } catch (e) {}
                delete state.bossBattleSessions[defeated.id];
              }

              state.floatTexts.push({
                text: '💀 BOSS MUTANTE DERROTADO!',
                x: bx * TILE_SIZE + TILE_SIZE / 2,
                y: by * TILE_SIZE - 12,
                color: '#facc15',
                opacity: 1.0,
                vy: -25
              });

            } else {
              // Abate do zumbi concluído: concede recompensa econômica direta de MNC sem poluir a tela com texto
              callbacksRef.current.onCollectBcoin?.(0.025);
            }
          }
        }

        // Rastreamento de estatísticas da rodada (Pedras destruídas pelo herói)
        if (hitter && hitter.id) {
          const ms = state.minerStats[hitter.id] || { blocksBroken: 0, bcoinEarned: 0, damageDealt: 0 };
          ms.blocksBroken = (ms.blocksBroken || 0) + 1;
          state.minerStats[hitter.id] = ms;
        }

        sfx.playRockHit?.();

        // Registra a destruição da jazida no motor de mapas individuais (Lógica Estritamente Visual)
        const pId = callbacksRef.current.playerId || 'player_default';
        const heroTiles = (state.miners || []).filter(m => m.status === 'work').map(m => ({
          c: Math.round(m.x),
          r: Math.round(m.y)
        }));
        // Usa diretamente o defeatedEnemy capturado ANTES do splice (linha 1257) para abater o deposit EXATO,
        // sem jamais atingir ou apagar outro zumbi inocente do mapa
        const killedEnemyId = defeatedEnemy?.id || null;
        const mapDamageResult = recordDepositDamage(pId, bx, by, 999999, heroTiles, killedEnemyId);
        const targetRemoveId = killedEnemyId || mapDamageResult?.deposit?.id || null;
        if (targetRemoveId) {
          state.enemies = (state.enemies || []).filter(e => e.id !== targetRemoveId);
        }
        if (mapDamageResult?.deposit) {
          // Atualiza mapDataRef localmente e injeta APENAS o zumbi recém-nascido no grid/hpMap
          // (não reinjeta deposits antigos cujos zumbis já caminharam para outra célula, evitando zumbis fantasma/piscando)
          if (mapDamageResult.currentMap) {
            mapDataRef.current = mapDamageResult.currentMap;
            state._lastSyncedMapRef = mapDamageResult.currentMap;
          }
          const spawned = mapDamageResult.respawnedDeposit;
          if (spawned && !spawned.isCompleted && spawned.r >= 0 && spawned.r < GRID_ROWS && spawned.c >= 0 && spawned.c < GRID_COLS) {
            const cellKey = `${spawned.c},${spawned.r}`;
            if (state.grid && state.grid[spawned.r][spawned.c] === BLOCK_EMPTY) {
              state.grid[spawned.r][spawned.c] = spawned.blockId || BLOCK_ZOMBIE;
            }
            if (state.hpMap) {
              state.hpMap[cellKey] = spawned.currentHp || (spawned.type === 'boss' ? 30 : 2);
            }
          }
          const isBossEvent = mapDamageResult.deposit.type === 'boss' ||
            mapDamageResult.deposit.blockId === BLOCK_BOSS ||
            mapDamageResult.respawnedDeposit?.type === 'boss' ||
            mapDamageResult.respawnedDeposit?.blockId === BLOCK_BOSS;
          if (isBossEvent || mapDamageResult.mapCleared) {
            callbacksRef.current.onDepositBroken?.(mapDamageResult);
          }
          if (mapDamageResult.currentMap) {
            state.enemies = syncEnemiesWithMap(state.enemies, mapDamageResult.currentMap, state.grid, state.hpMap);
          }
          // REGRA OFICIAL DO USUÁRIO: "quando aparecer o boss coloca um aviso na tela dizendo ALERTA BOSS PISCANDO UMAS 4 VEZES"
          if (mapDamageResult?.respawnedDeposit && (mapDamageResult.respawnedDeposit.type === 'boss' || mapDamageResult.respawnedDeposit.blockId === BLOCK_BOSS)) {
            triggerBossAlert(mapDamageResult.respawnedDeposit.id);
          }
        }

        // Verificação se todas as 20 jazidas foram destruídas (Renovação de Ciclo do Mapa Individual)
        let breakableCount = 0;
        for (let r = 0; r < GRID_ROWS; r++) {
          for (let c = 0; c < GRID_COLS; c++) {
            const bt = state.grid[r][c];
            if (bt !== BLOCK_EMPTY && bt !== BLOCK_BEDROCK) {
              breakableCount++;
            }
          }
        }

        // Mapa intermitente e perpétuo: sem interrupções de ciclo ou reset de mapa.
        // A horda se mantém contínua com 20 criaturas com respawn imediato nos cantos.
        // if ((breakableCount === 0 || mapDamageResult?.cycleCompleted) && !state.isMapClearing) {
        //   state.isMapClearing = true;
        //   callbacksRef.current.onMapCleared?.(mapDamageResult?.newMap);
        // }
      };

      // REGRA OFICIAL DO USUÁRIO: "Anti-Stacking de personagens tbm"
      // Recuperação de emergência: se algum herói estiver dentro de um obstáculo sólido ou da base militar,
      // reposiciona de forma suave e segura para uma coordenada válida do mapa
      state.miners.forEach(m => {
        if (m.status === 'house') return;
        const hx = Math.round(m.x);
        const hy = Math.round(m.y);
        const vx = Math.round(m.visualX !== undefined ? m.visualX : hx);
        const vy = Math.round(m.visualY !== undefined ? m.visualY : hy);
        const isInsideObstacle = isCityBuilding(hx, hy) || isBaseCompound(hx, hy) || isCityBuilding(vx, vy) || isBaseCompound(vx, vy);

        if (isInsideObstacle) {
          const fallbackCell = SAFE_HERO_SPAWN_POINTS.find(p => 
            !isCityBuilding(p.x, p.y) && 
            !isBaseCompound(p.x, p.y) && 
            !state.miners.some(other => other.id !== m.id && Math.round(other.x) === p.x && Math.round(other.y) === p.y)
          ) || { x: 6, y: 2 };

          m.x = fallbackCell.x;
          m.y = fallbackCell.y;
          m.visualX = fallbackCell.x;
          m.visualY = fallbackCell.y;
          m.activeMoveTarget = null;
          m.targetBlock = null;
          m.isMining = false;
          m.stuckTimer = 0;
        }
      });

      state.miners.forEach((miner, minerIndex) => {
        const maxHealth = Number(miner.maxHealth) > 0 ? Number(miner.maxHealth) : 100;
        let currentHealth = Number.isFinite(Number(miner.currentHealth)) ? Number(miner.currentHealth) : maxHealth;

        // Desgaste normal: 142,5 PV por hora enquanto o herói está efetivamente trabalhando.
        // O dano é igual para todas as raridades e não se aplica à reserva, fila ou ambulatório.
        if (miner.status === 'work' && currentHealth / maxHealth > 0.05) {
          currentHealth = Math.max(maxHealth * 0.05, currentHealth - (142.5 / 3600) * dt);
          miner.currentHealth = currentHealth;
        }

        // REGRA OFICIAL: ao atingir 5% de HP, encaminhar o herói ao ambulatório.
        // Quando um herói é ferido (<= 5% de vida), a Dra. Íris (Médica do Abrigo) resgata e leva o sobrevivente para o ambulatório
        if (miner.status !== 'house' && miner.status !== 'waiting_house' && (miner.status === 'injured' || miner.injuredAwaitingRescue || (currentHealth / maxHealth) * 100 <= 5)) {
          // Se o herói ferido estava na batalha do Boss, sua vaga de mineração original é reservada para o substituto herdar
          if (state.activeBossEvent && !state.activeBossEvent.returned) {
            if (state.activeBossEvent.savedPositions?.has(miner.id)) {
              const origPos = state.activeBossEvent.savedPositions.get(miner.id);
              state.activeBossEvent.savedPositions.delete(miner.id);
              state.activeBossEvent.vacantOriginalPositions.push({
                originalHeroId: miner.id,
                pos: origPos
              });
            }
          }

          miner.maxHealth = maxHealth;
          miner.currentHealth = Math.min(currentHealth, maxHealth * 0.05);
          miner.isMining = false;
          miner.targetBlock = null;
          miner.lockedEnemyId = null;
          miner.swingTimer = 0;

          if (miner.injuryQueueSequence == null || !Number.isFinite(Number(miner.injuryQueueSequence))) {
            state.nextInjuryQueueSequence = (Number(state.nextInjuryQueueSequence) || 0) + 1;
            miner.injuryQueueSequence = state.nextInjuryQueueSequence;
          }
          const capacity = houseConfigRef.current?.houseSlots ?? 5;
          const inHouse = state.miners.filter(m => m.status === 'house').length;

          if (inHouse < capacity) {
            // Leito livre no ambulatório: internação imediata sob cuidados da Dra. Íris
            miner.status = 'house';
            miner.injuryQueueSequence = null;
            miner.injuredAwaitingRescue = false;
            state.floatTexts.push({
              text: '🚑 AMBULATÓRIO (DRA. ÍRIS)',
              x: (miner.x || 2) * TILE_SIZE + TILE_SIZE / 2,
              y: (miner.y || 8) * TILE_SIZE - 12,
              color: '#38bdf8',
              opacity: 1.0,
              vy: -30
            });
          } else {
            // Ambulatório lotado: aguarda na fila de espera
            miner.status = 'waiting_house';
            miner.injuredAwaitingRescue = true;
            state.floatTexts.push({
              text: '⏳ FILA DO AMBULATÓRIO',
              x: (miner.x || 2) * TILE_SIZE + TILE_SIZE / 2,
              y: (miner.y || 8) * TILE_SIZE - 12,
              color: '#fbbf24',
              opacity: 1.0,
              vy: -25
            });
          }
          return;
        }

        // ====================================================================
        // TRATAMENTO MÉDICO NO AMBULATÓRIO DO ABRIGO (DRA. ÍRIS)
        // ====================================================================
        if (miner.status === 'house') {
          miner.isMining = false;
          miner.targetBlock = null;
          miner.lockedEnemyId = null;
          miner.swingTimer = 0;

          // Recuperação contínua oficial: Básico = 142,5 PV/h.
          // Reforçado e Avançado aplicam 125% e 150%, respectivamente.
          // A taxa é calibrada para cumprir os tempos oficiais por raridade.
          const recSpeedPct = houseConfigRef.current?.recoverySpeedPct || 100;
          const healRatePerSec = (142.5 / 3600) * (recSpeedPct / 100);
          miner.currentHealth = Math.min(maxHealth, (Number(miner.currentHealth) || (maxHealth * 0.05)) + healRatePerSec * dt);

          // Quando atinge 100% de vida: alta médica e retorno à reserva.
          if (miner.currentHealth >= maxHealth) {
            miner.currentHealth = maxHealth;
            miner.status = 'reserve';
            miner.injuredAwaitingRescue = false;
            miner.moveCooldown = 0.5;

            // Reposiciona o sobrevivente curado na zona tática correspondente
            const spawnPt = getSafeHeroSpawn(minerIndex);
            miner.x = spawnPt.x;
            miner.y = spawnPt.y;
            miner.visualX = spawnPt.x;
            miner.visualY = spawnPt.y;

            state.floatTexts.push({
              text: '💚 ALTA MÉDICA (RESERVA)',
              x: spawnPt.x * TILE_SIZE + TILE_SIZE / 2,
              y: spawnPt.y * TILE_SIZE - 12,
              color: '#22c55e',
              opacity: 1.0,
              vy: -35
            });

            // Se houver sobrevivente na fila (waiting_house), interna imediatamente no leito liberado
            const capacity = houseConfigRef.current?.houseSlots ?? 5;
            const currentInHouse = state.miners.filter(m => m.status === 'house').length;
            if (currentInHouse < capacity) {
              const nextInLine = state.miners
                .filter(m => m.status === 'waiting_house')
                .sort((a, b) => (Number(a.injuryQueueSequence) || 0) - (Number(b.injuryQueueSequence) || 0))[0];
              if (nextInLine) {
                nextInLine.status = 'house';
                nextInLine.injuryQueueSequence = null;
                nextInLine.injuredAwaitingRescue = false;
              }
            }
          }
          return;
        }

        // Fila de espera do ambulatório: checa se liberou vaga
        if (miner.status === 'waiting_house') {
          miner.isMining = false;
          miner.targetBlock = null;
          miner.lockedEnemyId = null;
          miner.swingTimer = 0;

          const capacity = houseConfigRef.current?.houseSlots ?? 5;
          const inHouse = state.miners.filter(m => m.status === 'house').length;
          const nextInLine = state.miners
            .filter(m => m.status === 'waiting_house')
            .sort((a, b) => (Number(a.injuryQueueSequence) || 0) - (Number(b.injuryQueueSequence) || 0))[0];
          if (inHouse < capacity && nextInLine?.id === miner.id) {
            miner.status = 'house';
            miner.injuryQueueSequence = null;
            miner.injuredAwaitingRescue = false;
            state.floatTexts.push({
              text: '🚑 VAGA LIBERADA (AMBULATÓRIO)',
              x: (miner.x || 2) * TILE_SIZE + TILE_SIZE / 2,
              y: (miner.y || 8) * TILE_SIZE - 12,
              color: '#38bdf8',
              opacity: 1.0,
              vy: -30
            });
          }
          return;
        }

        // 3. Reserva: herói inativo, sem consumo ou recuperação de energia.
        if (miner.status === 'reserve') {
          miner.isMining = false;
          miner.targetBlock = null;
          return;
        }

        // 4. Herói em espera no mapa: permanece inativo até ser convocado.
        if (miner.status === 'sleep') {
          if (isCanyon && isCanyonTrackOrTunnel(Math.round(miner.x), Math.round(miner.y), GRID_COLS, GRID_ROWS)) {
            miner.x = 2;
            miner.y = 8;
          }
          miner.isMining = false;
          miner.targetBlock = null;
          return;
        }

        if (typeof miner.x !== 'number' || isNaN(miner.x)) miner.x = 2;
        if (typeof miner.y !== 'number' || isNaN(miner.y)) miner.y = 8;

        const mx = Math.max(1, Math.min(GRID_COLS - 2, Math.round(miner.x)));
        const my = Math.max(1, Math.min(GRID_ROWS - 2, Math.round(miner.y)));

        // Garante que nenhum herói suba na base, outdoor ou obstáculos físicos da cidade
        if (isCityBuilding(mx, my) || isBaseCompound(mx, my)) {
          const safePoint = getSafeHeroSpawn(minerIndex);
          miner.x = safePoint.x;
          miner.y = safePoint.y;
          miner.visualX = safePoint.x;
          miner.visualY = safePoint.y;
          miner.targetBlock = null;
          miner.isMining = false;
        }

        // REGRA OFICIAL DO USUÁRIO: "e se quebrar interrompe a mineração"
        // ARMEIRO CONTRATADO: "recuperar as armas automaticamente"
        if (miner.durability !== undefined && miner.durability <= 0) {
          const isArmorerOk = Boolean(callbacksRef.current.isArmorerActive?.() || state.isArmorerActive);
          if (isArmorerOk) {
            miner.durability = 100;
            state.floatTexts.push({
              text: '🔧 REPARO AUTOMÁTICO (ARMEIRO)!',
              x: miner.x * TILE_SIZE + TILE_SIZE / 2,
              y: miner.y * TILE_SIZE - 12,
              color: '#f59e0b',
              opacity: 1,
              vy: -35
            });
            sfx.playMineAction();
          } else {
            miner.isMining = false;
            miner.targetBlock = null;
            miner.swingTimer = 0;
            return;
          }
        }

        // ====================================================================
        // REGRA OFICIAL DO USUÁRIO:
        // "quando heroi começa atacar um zumbi ele deve continuar atacando
        //  o mesmo zumbi ate mata-lo e nao deve caminhar enquanto isso"
        // ====================================================================

        // 1. Resolução do zumbi travado (Target Lock)
        let lockedEnemy = null;
        if (miner.lockedEnemyId) {
          lockedEnemy = state.enemies?.find(e => e.id === miner.lockedEnemyId);
        } else if (miner.isMining && miner.targetBlock) {
          lockedEnemy = state.enemies?.find(e => e.gx === miner.targetBlock.x && e.gy === miner.targetBlock.y);
          if (lockedEnemy) {
            miner.lockedEnemyId = lockedEnemy.id;
          }
        }

        // REGRA OFICIAL DO USUÁRIO: "quando o boss aparece todos os herois devem caminhar para perto dele e atacalo"
        // Se o Boss está vivo no mapa e o herói está focado em um zumbi comum (não-boss):
        // Cancela a trava no zumbi comum para que toda a equipe marche imediatamente em direção ao Boss!
        const isBossOnField = state.enemies?.some(e => (e.type === 'boss' || e.blockId === BLOCK_BOSS) && e.hp > 0);
        if (isBossOnField && lockedEnemy && lockedEnemy.type !== 'boss' && lockedEnemy.blockId !== BLOCK_BOSS) {
          lockedEnemy = null;
          miner.lockedEnemyId = null;
          miner.targetBlock = null;
          miner.isMining = false;
          miner.swingTimer = 0;
          miner.moveCooldown = 0;
        }

        // 2. Se o herói já começou a atacar um zumbi (possui lockedEnemy)
        if (lockedEnemy) {
          const cellKey = `${lockedEnemy.gx},${lockedEnemy.gy}`;
          const curHp = state.hpMap[cellKey] ?? lockedEnemy.hp;
          const blockType = state.grid[lockedEnemy.gy] ? state.grid[lockedEnemy.gy][lockedEnemy.gx] : BLOCK_EMPTY;
          const isAlive = curHp !== undefined && curHp > 0 && blockType !== BLOCK_EMPTY && blockType !== BLOCK_BEDROCK && (lockedEnemy.hp === undefined || lockedEnemy.hp > 0);
          const dist = Math.abs(lockedEnemy.gx - mx) + Math.abs(lockedEnemy.gy - my);
          const hasLoS = hasClearLineOfSight(mx, my, lockedEnemy.gx, lockedEnemy.gy);

          if (!isAlive || dist > COMBAT_RANGE || !hasLoS) {
            // Zumbi morto, fora de alcance tático (dist > 2) ou atrás de obstáculos sólidos:
            // Libera a trava para que o herói volte a caminhar e manobrar livremente!
            miner.lockedEnemyId = null;
            miner.targetBlock = null;
            miner.isMining = false;
            miner.swingTimer = 0;
            miner.moveCooldown = 0;
          } else {
            // ZUMBI VIVO! O herói ataca o alvo em combate fluido (sem travar os pés no chão)
            miner.targetBlock = { x: lockedEnemy.gx, y: lockedEnemy.gy };
            miner.isMining = true;

            // Vira o herói diretamente na direção do zumbi atacado
            if (lockedEnemy.gx < miner.x) {
              miner.targetDir = -1;
            } else if (lockedEnemy.gx > miner.x) {
              miner.targetDir = 1;
            }

            lockedEnemy.isUnderAttack = true;
            lockedEnemy.attackedTimer = 1.0;
            lockedEnemy.underAttackByHeroId = miner.id;
            const enemyCurrX = lockedEnemy.visualX ?? lockedEnemy.gx;
            if (Math.abs(miner.x - enemyCurrX) > 0.05) {
              lockedEnemy.facingDir = miner.x < enemyCurrX ? -1 : 1;
            }
          }
        } else if (miner.targetBlock) {
          // Bloco genérico sem enemy (jazida comum)
          const { x: tx, y: ty } = miner.targetBlock;
          const matchedEnemy = state.enemies?.find(e => e.gx === tx && e.gy === ty);
          if (matchedEnemy && (matchedEnemy.hp === undefined || matchedEnemy.hp > 0)) {
            miner.lockedEnemyId = matchedEnemy.id;
            miner.isMining = true;
          } else {
            const currentType = state.grid[ty] ? state.grid[ty][tx] : BLOCK_EMPTY;
            const cellKey = `${tx},${ty}`;
            const hasHp = state.hpMap[cellKey] !== undefined && state.hpMap[cellKey] > 0;
            const dist = Math.abs(tx - mx) + Math.abs(ty - my);

            if (currentType === BLOCK_EMPTY || currentType === BLOCK_BEDROCK || !hasHp || dist > COMBAT_RANGE) {
              miner.targetBlock = null;
              miner.isMining = false;
              miner.moveCooldown = 0;
            }
          }
        }

        // 3. Se o herói está sem alvo ou não está minerando, busca a próxima criatura taticamente
        if (!miner.targetBlock || !miner.isMining) {
          const decision = findNextHeroAction(miner, state.grid, state.miners, isCanyon, state.enemies);
          if (decision.action === 'mine' && decision.targetBlock) {
            miner.targetBlock = decision.targetBlock;
            miner.targetDir = decision.targetDir;
            miner.isMining = true;
            miner.swingTimer = 0.4;

            // Trava imediatamente no zumbi alvo para não trocar e não andar
            const matchedEnemy = state.enemies?.find(e => e.gx === decision.targetBlock.x && e.gy === decision.targetBlock.y);
            if (matchedEnemy) {
              miner.lockedEnemyId = matchedEnemy.id;
              matchedEnemy.isUnderAttack = true;
              matchedEnemy.attackedTimer = 2.0;
              matchedEnemy.isWalking = false;
              matchedEnemy.moveCooldown = 2.0;
              matchedEnemy.underAttackByHeroId = miner.id;
            }
          }
        }

        if (miner.isMining && miner.targetBlock) {
          // Garante que o herói SEMPRE esteja virado diretamente para o zumbi que está atacando
          if (miner.targetBlock.x < miner.x) {
            miner.targetDir = -1;
          } else if (miner.targetBlock.x > miner.x) {
            miner.targetDir = 1;
          }
          const effSpeed = Number(miner.speed) > 0 ? Number(miner.speed) : 1.0;
          miner.swingTimer = (Number.isFinite(miner.swingTimer) ? miner.swingTimer : 0) - dt * (effSpeed * 0.9);

          if (miner.swingTimer <= 0) {
            miner.swingTimer = 0.85;

            const { x: tx, y: ty } = miner.targetBlock;
            const blockType = state.grid[ty] ? state.grid[ty][tx] : BLOCK_EMPTY;
            const cellKey = `${tx},${ty}`;
            const targetEnemy = state.enemies?.find(e => (miner.lockedEnemyId && e.id === miner.lockedEnemyId) || (e.gx === tx && e.gy === ty));
            const curHp = state.hpMap[cellKey] ?? targetEnemy?.hp ?? 2;

            if (curHp === undefined || curHp <= 0 || blockType === BLOCK_EMPTY || blockType === BLOCK_BEDROCK) {
              miner.lockedEnemyId = null;
              miner.targetBlock = null;
              miner.isMining = false;
              miner.swingTimer = 0;
              miner.moveCooldown = 0;
              return;
            }

            if (targetEnemy) {
              targetEnemy.isUnderAttack = true;
              targetEnemy.attackedTimer = 1.0;
              targetEnemy.underAttackByHeroId = miner.id;
              const enemyCurrX = targetEnemy.visualX ?? targetEnemy.gx;
              if (Math.abs(miner.x - enemyCurrX) > 0.05) {
                targetEnemy.facingDir = miner.x < enemyCurrX ? -1 : 1;
              }
            }

            if (blockType !== BLOCK_EMPTY && blockType !== BLOCK_BEDROCK) {
              const cid = miner.classId;

              // Regra Oficial 3.1 & 7.0: Produção econômica de MNC contínua por tempo de trabalho ativo dos heróis
              const cph = miner.coinsPerHour || getHeroBaseCoinsPerHour(miner.rarity, miner.power);
              const strikeCoins = parseFloat(((((cph) / 3600) * 0.85) * MINING_PRODUCTION_MULTIPLIER).toFixed(8));
              if (strikeCoins > 0) {
                callbacksRef.current.onCollectBcoin?.(strikeCoins);
                if (miner.id) {
                  const ms = state.minerStats[miner.id] || { blocksBroken: 0, bcoinEarned: 0, damageDealt: 0 };
                  ms.bcoinEarned = parseFloat(((ms.bcoinEarned || 0) + strikeCoins).toFixed(4));
                  state.minerStats[miner.id] = ms;
                }
              }

              // Desgaste da durabilidade da arma calibrado por raridade (Lendário/Super Lendário ~12h, escalonado até Comum ~4h)
              if (miner.durability === undefined) miner.durability = 100;
              const targetRarity = miner.rarity || (miner.heroId && getHeroById(miner.heroId)?.rarity) || 'common';
              const wearLoss = getDurabilityLossPerStrike(targetRarity);
              miner.durability = Math.max(0, parseFloat((miner.durability - wearLoss).toFixed(4)));

              // REGRA OFICIAL DO USUÁRIO: "e se quebrar interrompe a mineração"
              // ARMEIRO CONTRATADO: "recuperar as armas automaticamente"
              if (miner.durability <= 0) {
                const isArmorerOk = Boolean(callbacksRef.current.isArmorerActive?.() || state.isArmorerActive);
                if (isArmorerOk) {
                  miner.durability = 100;
                  state.floatTexts.push({
                    text: '🔧 REPARO AUTOMÁTICO (ARMEIRO)!',
                    x: miner.x * TILE_SIZE + TILE_SIZE / 2,
                    y: miner.y * TILE_SIZE - 12,
                    color: '#f59e0b',
                    opacity: 1,
                    vy: -35
                  });
                  sfx.playMineAction();
                } else {
                  miner.durability = 0;
                  miner.isMining = false;
                  miner.targetBlock = null;
                  miner.swingTimer = 0;
                  state.floatTexts.push({
                    text: '🔧 ARMA QUEBRADA!',
                    x: miner.x * TILE_SIZE + TILE_SIZE / 2,
                    y: miner.y * TILE_SIZE - 12,
                    color: '#ef4444',
                    opacity: 1,
                    vy: -30
                  });
                  return;
                }
              }

              // Sem punições intermediárias (100% de capacidade). Apenas se quebrar (0%) é que interrompe a mineração.
              // Bônus de Arma / Picareta: Aumenta Poder e Chance de Crítico
              const weaponPower = miner.equippedGear?.weapon?.powerBonus || 0;
              const weaponCrit = miner.equippedGear?.weapon?.critBonus || 0;

              let hitDamage = miner.power + weaponPower;

              const critChance = (cid === 'brute' ? 0.28 : 0.05) + weaponCrit;
              const isCrit = Math.random() < critChance;
              if (isCrit) {
                hitDamage = hitDamage * 2;
              }

              const isZombie = blockType === BLOCK_ZOMBIE;
              const isBoss = blockType === BLOCK_BOSS;
              const effectiveCurHp = isZombie 
                ? (curHp > 2 ? 2 : curHp) 
                : (isBoss ? (curHp > 30 ? 30 : curHp) : curHp);
              
              // Sem punições intermediárias conforme regra oficial do usuário. Capacidade 100% até quebrar (0%).
              const hitDamageApplied = (isZombie || isBoss) ? (isCrit ? 2 : 1) : hitDamage;
              const newHp = Math.max(0, effectiveCurHp - hitDamageApplied);

              // Regra do usuário: sem textos flutuantes de ataque/dano/tiro poluindo a tela
              if (isZombie && newHp <= 0) {
                // Sem texto ao abater zumbi comum
              } else if (isBoss && newHp <= 0) {
                state.floatTexts.push({
                  text: '💥 BOSS DERROTADO!',
                  x: tx * TILE_SIZE + TILE_SIZE / 2,
                  y: ty * TILE_SIZE + 10,
                  color: '#ef4444',
                  opacity: 1,
                  vy: -45
                });
              } else if (!isZombie && !isBoss && isCrit) {
                sfx.playCritHit?.();
              }

              // Rastreia dano total infligido pelo herói
              if (miner && miner.id) {
                const ms = state.minerStats[miner.id] || { blocksBroken: 0, bcoinEarned: 0, damageDealt: 0 };
                ms.damageDealt = (ms.damageDealt || 0) + ((isZombie || isBoss) ? hitDamageApplied : hitDamage);
                state.minerStats[miner.id] = ms;
              }

              // Traçantes luminosos e dinâmicos de projétil saindo da arma do herói até o zumbi
              const shotOriginX = mx * TILE_SIZE + TILE_SIZE / 2;
              const shotOriginY = my * TILE_SIZE + TILE_SIZE / 2 - 4;
              const shotTargetX = tx * TILE_SIZE + TILE_SIZE / 2;
              const shotTargetY = ty * TILE_SIZE + TILE_SIZE / 2;
              const shotDist = Math.hypot(shotTargetX - shotOriginX, shotTargetY - shotOriginY);

              const heroInfo = miner.heroId ? getHeroById(miner.heroId) : null;
              const weaponInfo = (miner.weaponId ? getWeaponById(miner.weaponId) : null) || (heroInfo?.weaponId ? getWeaponById(heroInfo.weaponId) : null);
              const wid = weaponInfo?.id || heroInfo?.weaponId || '';

              if (wid === 'grenade') {
                // Granada: detonação com explosão em área no zumbi
                sfx.playDynamiteBlast?.();
                for (let s = 0; s < 14; s++) {
                  const ang = Math.random() * Math.PI * 2;
                  state.sparks.push({
                    x: shotTargetX,
                    y: shotTargetY,
                    vx: Math.cos(ang) * (45 + Math.random() * 80),
                    vy: Math.sin(ang) * (45 + Math.random() * 80) - 15,
                    color: Math.random() > 0.4 ? '#facc15' : (Math.random() > 0.5 ? '#f97316' : '#ef4444'),
                    life: 0.35,
                    maxLife: 0.35
                  });
                }
              } else if (wid === 'flamethrower') {
                // Lança-chamas: cone de fogo contínuo
                for (let b = 1; b <= 5; b++) {
                  const fraction = b / 5;
                  state.sparks.push({
                    x: shotOriginX + (shotTargetX - shotOriginX) * fraction + (Math.random() - 0.5) * 8,
                    y: shotOriginY + (shotTargetY - shotOriginY) * fraction + (Math.random() - 0.5) * 8,
                    vx: ((shotTargetX - shotOriginX) / (shotDist || 1)) * (220 + Math.random() * 80),
                    vy: ((shotTargetY - shotOriginY) / (shotDist || 1)) * (220 + Math.random() * 80),
                    color: Math.random() > 0.4 ? '#f97316' : (Math.random() > 0.5 ? '#fef08a' : '#dc2626'),
                    life: 0.28,
                    maxLife: 0.28
                  });
                }
              } else if (wid === 'molotov') {
                // Molotov: estilhaço de garrafa e labaredas acesas
                sfx.playChestDrop?.();
                for (let s = 0; s < 10; s++) {
                  const ang = Math.random() * Math.PI * 2;
                  state.sparks.push({
                    x: shotTargetX,
                    y: shotTargetY,
                    vx: Math.cos(ang) * (30 + Math.random() * 65),
                    vy: Math.sin(ang) * (30 + Math.random() * 65) - 10,
                    color: Math.random() > 0.4 ? '#f97316' : '#fef08a',
                    life: 0.40,
                    maxLife: 0.40
                  });
                }
              } else {
                // Projétil balístico convencional
                for (let b = 1; b <= 3; b++) {
                  const fraction = b / 4;
                  state.sparks.push({
                    x: shotOriginX + (shotTargetX - shotOriginX) * fraction,
                    y: shotOriginY + (shotTargetY - shotOriginY) * fraction,
                    vx: ((shotTargetX - shotOriginX) / (shotDist || 1)) * 340,
                    vy: ((shotTargetY - shotOriginY) / (shotDist || 1)) * 340,
                    color: isCrit ? '#ef4444' : '#facc15',
                    life: 0.18,
                    maxLife: 0.18
                  });
                }

                // Faíscas visuais no ponto de impacto
                const sparkColor = cid === 'mage' ? '#dc2626' : (isCrit ? '#f97316' : '#fef08a');
                for (let s = 0; s < (isCrit ? 8 : 4); s++) {
                  state.sparks.push({
                    x: tx * TILE_SIZE + TILE_SIZE / 2,
                    y: ty * TILE_SIZE + TILE_SIZE / 2,
                    vx: (Math.random() - 0.5) * 110,
                    vy: (Math.random() - 0.5) * 110,
                    color: sparkColor,
                    life: 0.28,
                    maxLife: 0.28
                  });
                }
              }

              // Passiva do Engenheiro: Dinamite a cada 4 batidas causando splash nos blocos vizinhos
              if (cid === 'engineer') {
                miner.dynamiteCount = (miner.dynamiteCount || 0) + 1;
                if (miner.dynamiteCount >= 4) {
                  miner.dynamiteCount = 0;
                  sfx.playDynamiteBlast?.();
                  state.floatTexts.push({
                    text: `🧨 DINAMITE EM ÁREA!`,
                    x: tx * TILE_SIZE + TILE_SIZE / 2,
                    y: ty * TILE_SIZE - 12,
                    color: '#eab308',
                    opacity: 1,
                    vy: -48
                  });

                  const splashNeighbors = [
                    { x: tx + 1, y: ty },
                    { x: tx - 1, y: ty },
                    { x: tx, y: ty + 1 },
                    { x: tx, y: ty - 1 }
                  ];

                  splashNeighbors.forEach(sn => {
                    if (sn.x >= 0 && sn.x < GRID_COLS && sn.y >= 0 && sn.y < GRID_ROWS) {
                      const sType = state.grid[sn.y][sn.x];
                      if (sType !== BLOCK_EMPTY && sType !== BLOCK_BEDROCK) {
                        const sKey = `${sn.x},${sn.y}`;
                        const sCur = state.hpMap[sKey] || 1;
                        const sDmg = Math.max(1, Math.round(miner.power * 0.8));
                        const sNew = sCur - sDmg;
                        state.floatTexts.push({
                          text: `-${sDmg}`,
                          x: sn.x * TILE_SIZE + TILE_SIZE / 2,
                          y: sn.y * TILE_SIZE + 10,
                          color: '#f59e0b',
                          opacity: 1,
                          vy: -30
                        });
                        if (sNew <= 0) {
                          breakBlockAt(sn.x, sn.y, sType, miner);
                        } else {
                          state.hpMap[sKey] = sNew;
                        }
                      }
                    }
                  });
                }
              }

              // Bloco alvo / zumbi destruído
              if (newHp <= 0) {
                breakBlockAt(tx, ty, blockType, miner);
                miner.lockedEnemyId = null;
                miner.targetBlock = null;
                miner.isMining = false;
                miner.moveCooldown = 0;
              } else {
                state.hpMap[cellKey] = newHp;
              }
            }
          }
          return;
        }

        // Navegação e marcha inteligente em direção à próxima jazida/zumbi do mapa
        // ESTE BLOCO SÓ EXECUTA SE O HERÓI NÃO ESTIVER EM COMBATE ATACANDO UM ZUMBI
        miner.moveCooldown = (miner.moveCooldown || 0) - dt * (miner.speed || 1);

        // REGRA OFICIAL DO USUÁRIO: "QUANDO ISSO ACONTECER DEVE REESPAUNAR EM OUTRO LOCAL LIVRE"
        // Detecção de travamento real: apenas se o herói estiver fora de combate e preso na MESMA célula por mais de 5.0 segundos
        const curTileX = Math.round(miner.x);
        const curTileY = Math.round(miner.y);

        if (!miner.isMining) {
          if (miner.lastTrackedTileX === curTileX && miner.lastTrackedTileY === curTileY) {
            miner.stuckTimer = (miner.stuckTimer || 0) + dt;
          } else {
            miner.lastTrackedTileX = curTileX;
            miner.lastTrackedTileY = curTileY;
            miner.stuckTimer = 0;
          }
        } else {
          miner.stuckTimer = 0;
          miner.lastTrackedTileX = curTileX;
          miner.lastTrackedTileY = curTileY;
        }

        // Se o herói ficou realmente encurralado na mesma célula sem conseguir avançar por mais de 5.0 segundos:
        if (miner.stuckTimer > 5.0) {
          const freeCell = findNearestFreeHeroCell(curTileX, curTileY, miner.id, state.miners, state.grid, isCanyon, state.enemies);
          const fallbackCell = SAFE_HERO_SPAWN_POINTS.find(p => 
            !isCityBuilding(p.x, p.y) && 
            !isBaseCompound(p.x, p.y) && 
            !state.miners.some(o => o.id !== miner.id && Math.round(o.x) === p.x && Math.round(o.y) === p.y)
          ) || { x: 2, y: 5 };

          const targetSpawn = freeCell || fallbackCell;
          miner.x = targetSpawn.x;
          miner.y = targetSpawn.y;
          miner.visualX = targetSpawn.x;
          miner.visualY = targetSpawn.y;
          miner.lastTrackedTileX = targetSpawn.x;
          miner.lastTrackedTileY = targetSpawn.y;
          miner.stuckTimer = 0;
          miner.moveCooldown = 0.35;
          miner.isMining = false;
          miner.lockedEnemyId = null;

          state.floatTexts.push({
            text: '📍 Reespawn Livre',
            x: targetSpawn.x * TILE_SIZE + TILE_SIZE / 2,
            y: targetSpawn.y * TILE_SIZE,
            color: '#38bdf8',
            opacity: 0.9,
            vy: -18
          });
        }

        const visualDistPending = Math.hypot(
          miner.x - (miner.visualX !== undefined ? miner.visualX : miner.x),
          miner.y - (miner.visualY !== undefined ? miner.visualY : miner.y)
        );

        // Só decide o próximo passo ou começa a atirar depois de chegar fisicamente na célula atual
        // (elimina o efeito amador de "deslizar/patinar" rápido entre tiles)
        if (miner.moveCooldown <= 0 && visualDistPending <= 0.08) {
          miner.moveCooldown = 0.05;

          const decision = findNextHeroAction(miner, state.grid, state.miners, isCanyon, state.enemies);

          if (decision.action === 'mine' && decision.targetBlock) {
            const curX = Math.round(miner.x);
            const curY = Math.round(miner.y);

            // REGRA OFICIAL DO USUÁRIO & ANTI PING-PONG:
            // 1. Se o herói já está minerando/atirando (miner.isMining), ele NÃO é expulso por outro herói que cruza sua célula.
            // 2. Se está começando a atirar agora, só não deve estacionar se OUTRO herói já estiver fixo e atirando nesta célula
            //    ou se houver um zumbi na mesma célula.
            const isAnotherHeroShootingHere = state.miners.some(o => 
              o.id !== miner.id && 
              o.isMining && 
              Math.round(o.x) === curX && 
              Math.round(o.y) === curY
            );
            const isOverlappingZombie = state.enemies?.some(e => 
              (e.hp === undefined || e.hp > 0) && 
              Math.round(e.gx) === curX && 
              Math.round(e.gy) === curY
            );

            // Se outro herói já é o atirador fixo desta célula, este herói não para aqui; continua sua marcha
            if (!miner.isMining && (isAnotherHeroShootingHere || isOverlappingZombie)) {
              miner.moveCooldown = 0.2;
              miner.isMining = false;
              miner.targetBlock = null;
              return;
            }

            miner.targetBlock = decision.targetBlock;
            miner.targetDir = decision.targetDir;
            miner.isMining = true;
            miner.swingTimer = 0.4;
            const matchedEnemy = state.enemies?.find(e => e.gx === decision.targetBlock.x && e.gy === decision.targetBlock.y);
            if (matchedEnemy) {
              miner.lockedEnemyId = matchedEnemy.id;
              matchedEnemy.isUnderAttack = true;
              matchedEnemy.attackedTimer = 2.0;
              matchedEnemy.isWalking = false;
              matchedEnemy.moveCooldown = 2.0;
              matchedEnemy.underAttackByHeroId = miner.id;
            }
          } else if (decision.action === 'move' && decision.nextStep) {
            const curX = Math.round(miner.x);
            const curY = Math.round(miner.y);
            const nextX = decision.nextStep.x;
            const nextY = decision.nextStep.y;

            // Prevenção de troca simultânea mútua de células (Swap ping-pong):
            // Se outro herói está em nextStep e pretende ir para a célula atual deste herói,
            // serializa a passagem para um passar primeiro e o outro aguardar brevemente.
            const swapPartner = state.miners.find(o => 
              o.id !== miner.id && 
              Math.round(o.x) === nextX && 
              Math.round(o.y) === nextY && 
              o.activeMoveTarget && 
              o.activeMoveTarget.x === curX && 
              o.activeMoveTarget.y === curY
            );
            if (swapPartner && String(miner.id) > String(swapPartner.id)) {
              miner.moveCooldown = 0.15;
              miner.activeMoveTarget = null;
              return;
            }
            if (isCityBuilding(nextX, nextY) || isBaseCompound(nextX, nextY)) {
              miner.activeMoveTarget = null;
              miner.moveCooldown = 0.35;
              return;
            }

            miner.activeMoveTarget = { x: nextX, y: nextY };

            // Movimentação livre: heróis caminham continuamente passo a passo até a próxima célula
            miner.x = decision.nextStep.x;
            miner.y = decision.nextStep.y;
            miner.isMining = false;
            miner.activeMoveTarget = null;
            if (decision.nextStep.dir) {
              miner.targetDir = decision.nextStep.dir;
            }
          }
        }
      });

      // Passo 3: Caminhada contínua em velocidade linear constante (substitui lerp exponencial que dava efeito de "deslize")
      state.miners.forEach(m => {
        if (m.visualX === undefined || isNaN(m.visualX)) m.visualX = m.x;
        if (m.visualY === undefined || isNaN(m.visualY)) m.visualY = m.y;
        const dx = m.x - m.visualX;
        const dy = m.y - m.visualY;
        const dist = Math.hypot(dx, dy);
        if (dist > 0.015) {
          // Velocidade natural de caminhada (~1.55 a 2.35 tiles/s)
          const walkSpeed = Math.min(2.35, 1.45 + (m.speed || 1) * 0.14);
          const maxStep = walkSpeed * dt;
          if (dist <= maxStep) {
            m.visualX = m.x;
            m.visualY = m.y;
            m.isPhysicallyMoving = false;
          } else {
            m.visualX += (dx / dist) * maxStep;
            m.visualY += (dy / dist) * maxStep;
            m.isPhysicallyMoving = true;
            if (Math.abs(dx) > 0.01) {
              m.targetDir = dx > 0 ? 1 : -1;
            }
          }
        } else {
          m.visualX = m.x;
          m.visualY = m.y;
          m.isPhysicallyMoving = false;
        }
      });

      // 1.5. ATUALIZAÇÃO DOS PROJÉTEIS DE GOSMA VERDE (ZUMBIS & BOSS)
      state.slimes = state.slimes || [];
      for (let i = state.slimes.length - 1; i >= 0; i--) {
        const s = state.slimes[i];
        s.progress += dt * s.speed;

        s.currentX = s.startX + (s.targetX - s.startX) * s.progress;
        s.currentY = s.startY + (s.targetY - s.startY) * s.progress - Math.sin(s.progress * Math.PI) * s.arcHeight;

        // Rastro de gotículas de gosma verde
        if (Math.random() < 0.65) {
          state.sparks.push({
            x: s.currentX + (Math.random() - 0.5) * 6,
            y: s.currentY + (Math.random() - 0.5) * 6,
            vx: (Math.random() - 0.5) * 15,
            vy: (Math.random() - 0.5) * 15,
            color: Math.random() > 0.4 ? '#84cc16' : '#22c55e',
            life: 0.25,
            maxLife: 0.25
          });
        }

        // Impacto no herói ou solo
        if (s.progress >= 1.0) {
          for (let sp = 0; sp < (s.isBoss ? 12 : 6); sp++) {
            const ang = Math.random() * Math.PI * 2;
            state.sparks.push({
              x: s.targetX,
              y: s.targetY,
              vx: Math.cos(ang) * (25 + Math.random() * 45),
              vy: Math.sin(ang) * (25 + Math.random() * 45),
              color: Math.random() > 0.4 ? '#84cc16' : '#15803d',
              life: 0.30,
              maxLife: 0.30
            });
          }

          const hitHero = state.miners?.find(m => m.id === s.targetHeroId);
          if (hitHero) {
            const maxHealth = Number(hitHero.maxHealth) > 0 ? Number(hitHero.maxHealth) : 100;
            const currentHealth = Number.isFinite(Number(hitHero.currentHealth)) ? Number(hitHero.currentHealth) : maxHealth;
            const healthPct = (currentHealth / maxHealth) * 100;

            // Heróis feridos (5% de vida ou menos) não recebem dano de nenhuma criatura.
            if (hitHero.status === 'work' && healthPct > 5 && !hitHero.injuredAwaitingRescue) {
              const nextHealth = Math.max(maxHealth * 0.05, currentHealth - s.damage);
              hitHero.maxHealth = maxHealth;
              hitHero.currentHealth = nextHealth;

              if ((nextHealth / maxHealth) * 100 <= 5) {
                hitHero.status = 'injured';
                hitHero.injuredAwaitingRescue = true;
                hitHero.isMining = false;
                hitHero.targetBlock = null;
                hitHero.lockedEnemyId = null;
                hitHero.swingTimer = 0;
                hitHero.moveCooldown = 0;
                state.floatTexts.push({
                  text: 'FERIDO! 5% PV',
                  x: s.targetX,
                  y: s.targetY - 14,
                  color: '#fbbf24',
                  opacity: 1.0,
                  vy: -28
                });
              }
            }
          }

          if (s.isBoss) {
            state.slimePuddles = state.slimePuddles || [];
            state.slimePuddles.push({
              x: s.targetX,
              y: s.targetY,
              radius: 18,
              life: 2.8,
              maxLife: 2.8
            });
          }

          state.slimes.splice(i, 1);
        }
      }

      state.slimePuddles = state.slimePuddles || [];
      for (let i = state.slimePuddles.length - 1; i >= 0; i--) {
        const p = state.slimePuddles[i];
        p.life -= dt;
        if (p.life <= 0) state.slimePuddles.splice(i, 1);
      }

      // 2. PARTÍCULAS & FAÍSCAS
      for (let i = state.sparks.length - 1; i >= 0; i--) {
        const s = state.sparks[i];
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.life -= dt;
        if (s.life <= 0) state.sparks.splice(i, 1);
      }
      if (state.sparks.length > 60) state.sparks.splice(0, state.sparks.length - 60);

      for (let i = state.particles.length - 1; i >= 0; i--) {
        const p = state.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) state.particles.splice(i, 1);
      }
      if (state.particles.length > 80) state.particles.splice(0, state.particles.length - 80);

      for (let i = state.floatTexts.length - 1; i >= 0; i--) {
        const ft = state.floatTexts[i];
        ft.y += ft.vy * dt;
        ft.opacity -= dt * 1.1;
        if (ft.opacity <= 0) state.floatTexts.splice(i, 1);
      }
      if (state.floatTexts.length > 32) state.floatTexts.splice(0, state.floatTexts.length - 32);

      // ==========================================
      // RENDERIZAÇÃO EM ALTA DEFINIÇÃO (RETINA)
      // ==========================================
      ctx.save();
      ctx.scale(dpr, dpr);

      ctx.clearRect(0, 0, logicalWidth, logicalHeight);

      // Verificação do status do Boss para efeitos da torre de sirene e névoa
      const bossEnemy = state.enemies?.find(e => e.type === 'boss' && (e.hp === undefined || e.hp > 0));
      const isBossAlive = Boolean(bossEnemy);

      // REGRA OFICIAL DO USUÁRIO: "quando aparecer o boss coloca um aviso na tela dizendo ALERTA BOSS PISCANDO UMAS 4 VEZES"
      if (bossEnemy && bossEnemy.id !== state.lastSeenBossId) {
        state.lastSeenBossId = bossEnemy.id;
        triggerBossAlert(bossEnemy.id);
      } else if (!isBossAlive) {
        state.lastSeenBossId = null;
      }

      // Sirene de alarme da torre de vigia toca periodicamente enquanto o Boss estiver vivo
      if (isBossAlive) {
        state.sirenSoundTimer = (state.sirenSoundTimer || 0) + dt;
        if (state.sirenSoundTimer >= 2.8) {
          state.sirenSoundTimer = 0;
          sfx.playSirenWail?.();
        }
      } else {
        state.sirenSoundTimer = 0;
      }

      const railY = 5 * TILE_SIZE + 24;
      drawContinuousCaveFloor(ctx, logicalWidth, logicalHeight, mine, now, isBossAlive, houseVisualRef.current, true);
      if (mine?.id !== 'canyon') {
        drawTunnelPortals(ctx, logicalWidth, railY);
      }

      // 1. Paredões e Pilares Indestrutíveis da Caverna
      // No Mapa da Cidade de Sobrevivência (mine.id === 'canyon'), os edifícios e ruínas já estão
      // perfeitamente ilustrados na arte de fundo (/city_map.webp). Nenhuma pedra de caverna é desenhada.
      if (mine?.id !== 'canyon') {
        for (let r = 0; r < GRID_ROWS; r++) {
          for (let c = 0; c < GRID_COLS; c++) {
            const block = state.grid[r][c];
            if (block !== BLOCK_BEDROCK) continue;
            if (r === 0 || r === GRID_ROWS - 1 || c === 0 || c === GRID_COLS - 1) continue;

            const px = c * TILE_SIZE;
            const py = r * TILE_SIZE;
            const sprite = rockSpriteManager.sprites?.rock;

            if (sprite) {
              const aspect = (sprite.width && sprite.height) ? (sprite.width / sprite.height) : 1.05;
              const bW = Math.floor(TILE_SIZE * 0.72);
              const bH = Math.max(20, Math.floor(bW / aspect));
              const bX = px + Math.floor((TILE_SIZE - bW) / 2);
              const bY = py + TILE_SIZE - bH - 2;

              ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
              ctx.beginPath();
              ctx.ellipse(px + TILE_SIZE / 2, py + TILE_SIZE - 2, bW * 0.42, 3.5, 0, 0, Math.PI * 2);
              ctx.fill();

              ctx.drawImage(sprite, bX, bY, bW, bH);
            } else {
              drawVectorCartoonRock(ctx, px, py, TILE_SIZE, 'bedrock', mine, 1, now);
            }
          }
        }
      }

      // 1.8. POÇAS ÁCIDAS BORBULHANTES NO CHÃO (DEIXADAS PELO BOSS)
      if (state.slimePuddles && state.slimePuddles.length > 0) {
        for (let i = 0; i < state.slimePuddles.length; i++) {
          const p = state.slimePuddles[i];
          const alpha = Math.min(1, p.life / 0.6) * 0.42;
          ctx.fillStyle = `rgba(34, 197, 94, ${alpha * 0.7})`;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, p.radius, p.radius * 0.42, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = `rgba(132, 204, 22, ${alpha})`;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, p.radius * 0.55, p.radius * 0.23, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Atualiza animações de zumbis abatidos (caindo e sumindo lentamente)
      if (state.dyingEnemies && state.dyingEnemies.length > 0) {
        for (let i = state.dyingEnemies.length - 1; i >= 0; i--) {
          const d = state.dyingEnemies[i];
          d.elapsed += dt;
          if (d.elapsed >= d.fallDuration + d.holdDuration + d.fadeDuration) {
            state.dyingEnemies.splice(i, 1);
          }
        }
      }

      // 1.9. ZUMBIS ABATIDOS NO CHÃO (CAINDO E DESAPARECENDO LENTAMENTE, SOB OS VIVOS)
      if (state.dyingEnemies && state.dyingEnemies.length > 0) {
        for (let i = 0; i < state.dyingEnemies.length; i++) {
          drawDyingEnemy(ctx, state.dyingEnemies[i]);
        }
      }

      // 2. RENDERIZAÇÃO COM PROFUNDIDADE 2.5D NA TORRE DE SIRENE:
      // Quem estiver atrás da base da torre (py <= towerBaseY) é desenhado ANTES dela (passa por trás, nunca por cima!)
      const towerBaseY = (typeof window !== 'undefined' && window.sirenTowerCoordinates?.baseY)
        ? window.sirenTowerCoordinates.baseY
        : (4.55 * TILE_SIZE);

      const drawMinerItem = (miner, minerIndex) => {
        const classInfo = MINER_CLASSES[miner.classId] || MINER_CLASSES.miner;
        const rx = miner.visualX !== undefined ? miner.visualX : miner.x;
        const ry = miner.visualY !== undefined ? miner.visualY : miner.y;
        const mx = rx * TILE_SIZE + TILE_SIZE / 2;
        const my = ry * TILE_SIZE + TILE_SIZE / 2;
        const swingProgress = miner.swingTimer ? Math.max(0, Math.min(1, 1 - (miner.swingTimer / 0.85))) : 0;

        let faceDir = miner.targetDir || 1;
        if (miner.targetBlock) {
          if (miner.targetBlock.x < rx) faceDir = -1;
          else if (miner.targetBlock.x > rx) faceDir = 1;
        }

        drawMinerCharacter(ctx, mx, my, miner, classInfo, now, swingProgress, faceDir, minerIndex);
      };

      // 2A. Zumbis e heróis ATRÁS da torre de sirene
      if (state.enemies && state.enemies.length > 0) {
        for (let i = 0; i < state.enemies.length; i++) {
          const enemy = state.enemies[i];
          const py = (enemy.visualY ?? enemy.gy) * TILE_SIZE + TILE_SIZE / 2;
          if (py <= towerBaseY) drawEnemyCharacter(ctx, enemy, now);
        }
      }
      for (let i = 0; i < state.miners.length; i++) {
        const miner = state.miners[i];
        if (miner.status === 'house' || miner.status === 'reserve' || miner.status === 'sleep') continue;
        const ry = miner.visualY !== undefined ? miner.visualY : miner.y;
        const my = ry * TILE_SIZE + TILE_SIZE / 2;
        if (my <= towerBaseY) drawMinerItem(miner, i);
      }

      // 2B. TORRE DE SIRENE (desenhada SOBRE quem passa atrás dela e ATRÁS de quem passa na frente da base)
      drawSirenTower(ctx, now, isBossAlive);

      // 2C. Zumbis e heróis NA FRENTE da base da torre
      if (state.enemies && state.enemies.length > 0) {
        for (let i = 0; i < state.enemies.length; i++) {
          const enemy = state.enemies[i];
          const py = (enemy.visualY ?? enemy.gy) * TILE_SIZE + TILE_SIZE / 2;
          if (py > towerBaseY) drawEnemyCharacter(ctx, enemy, now);
        }
      }

      state.sparks.forEach(s => {
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2, 0, Math.PI * 2);
        ctx.fill();
      });

      state.particles.forEach(p => {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size || 2.5, 0, Math.PI * 2);
        ctx.fill();
      });

      // 2.5. PROJÉTEIS DE GOSMA VERDE (VOANDO EM ARCO PARABÓLICO)
      if (state.slimes && state.slimes.length > 0) {
        for (let i = 0; i < state.slimes.length; i++) {
          const s = state.slimes[i];
          const r = s.radius || 5;
          ctx.fillStyle = '#15803d';
          ctx.beginPath();
          ctx.arc(s.currentX, s.currentY, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#84cc16';
          ctx.beginPath();
          ctx.arc(s.currentX, s.currentY, r * 0.65, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(s.currentX - r * 0.2, s.currentY - r * 0.2, r * 0.28, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // REGRA OFICIAL DO USUÁRIO: "nao estou vendo a dra na base, jogadores em recuperação devem aparecer deitados no leito, um em cada leito"
      drawBaseInfirmaryAndPatients(ctx, state, now);

      for (let i = 0; i < state.miners.length; i++) {
        const miner = state.miners[i];
        if (miner.status === 'house' || miner.status === 'reserve' || miner.status === 'sleep') continue;
        const ry = miner.visualY !== undefined ? miner.visualY : miner.y;
        const my = ry * TILE_SIZE + TILE_SIZE / 2;
        if (my > towerBaseY) drawMinerItem(miner, i);
      }

      // Ciclo Dia/Noite Automático (ou travado em Dia/Noite) com luzes quentes da base em cache 60fps
      drawDayNightOverlay(ctx, logicalWidth, logicalHeight, now, dayNightModeRef.current);

      // Gestão suave da névoa verde atmosférica enquanto o Boss estiver vivo no mapa
      const targetFogAlpha = isBossAlive ? 1.0 : 0.0;
      if (state.bossFogAlpha === undefined) {
        state.bossFogAlpha = targetFogAlpha;
      } else {
        const fadeSpeed = isBossAlive ? 1.2 : 0.8;
        if (state.bossFogAlpha < targetFogAlpha) {
          state.bossFogAlpha = Math.min(targetFogAlpha, state.bossFogAlpha + dt * fadeSpeed);
        } else if (state.bossFogAlpha > targetFogAlpha) {
          state.bossFogAlpha = Math.max(targetFogAlpha, state.bossFogAlpha - dt * fadeSpeed);
        }
      }

      // Renderiza pequena névoa verde por todo o mapa enquanto o Boss estiver no jogo e vivo
      if (state.bossFogAlpha > 0.005) {
        drawBossGreenFog(ctx, logicalWidth, logicalHeight, state.bossFogAlpha, now, bossEnemy);
      }

      if (state.floatTexts.length > 0) {
        ctx.save();
        ctx.font = 'bold 13px monospace';
        ctx.textAlign = 'center';
        for (let i = 0; i < state.floatTexts.length; i++) {
          const ft = state.floatTexts[i];
          ctx.globalAlpha = Math.max(0, ft.opacity);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
          ctx.fillText(ft.text, ft.x + 1, ft.y + 1);
          ctx.fillStyle = ft.color;
          ctx.fillText(ft.text, ft.x, ft.y);
        }
        ctx.restore();
      }

      // MÁSCARA INTERATIVA DE DESENHO E EDIÇÃO DE BLOQUEIOS NO MAPA
      if (editorPropsRef.current.isCollisionEditorOpen) {
        drawCollisionEditorOverlay(
          ctx, 
          logicalWidth, 
          logicalHeight, 
          editorPropsRef.current.showCollisionGrid, 
          editorPropsRef.current.showCollisionCoordinates, 
          hoverCellRef.current, 
          editorPropsRef.current.collisionEditorTool,
          editorPropsRef.current.collisionBrushSize || 1
        );
      }

      ctx.restore();

      // Rotação Automática Inteligente da Mina & Gestão de Vagas da Casa
      if (!state.lastRelayCheck || now - state.lastRelayCheck > 1200) {
        state.lastRelayCheck = now;
        
        // A. Alocar quem está esperando na fila da Casa se houver leito livre
        const capacity = houseConfigRef.current?.houseSlots ?? 5;
        let inHouse = state.miners.filter(m => m.status === 'house').length;
        if (inHouse < capacity) {
          for (const m of state.miners) {
            if (m.status === 'waiting_house' && inHouse < capacity) {
              m.status = 'house';
              inHouse++;
            }
          }
        }

        // B. Manter até 15 mineradores trabalhando (seleção dos mais eficientes)
        const workingCount = state.miners.filter(m => m.status === 'work').length;
        const slotsNeeded = Math.max(0, 15 - workingCount);
        if (slotsNeeded > 0) {
          const readyCandidates = state.miners
            .filter(m => m.status === 'reserve' || m.status === 'sleep')
            .sort((a, b) => (b.power * 1.5 + b.speed * 10) - (a.power * 1.5 + a.speed * 10));

          for (let i = 0; i < Math.min(slotsNeeded, readyCandidates.length); i++) {
            const recruit = readyCandidates[i];
            recruit.status = 'work';

            // REGRA OFICIAL DO USUÁRIO: Se outro herói assumir vaga durante a batalha,
            // o substituto herda a posição original de mineração do herói substituído e é transportado para o combate
            if (state.activeBossEvent && !state.activeBossEvent.returned && state.activeBossEvent.vacantOriginalPositions?.length > 0) {
              const vacant = state.activeBossEvent.vacantOriginalPositions.shift();
              state.activeBossEvent.savedPositions.set(recruit.id, vacant.pos);

              const curBoss = state.enemies?.find(e => (e.type === 'boss' || e.blockId === BLOCK_BOSS) && (e.hp === undefined || e.hp > 0));
              if (curBoss) {
                const combatSpots = getValidCombatPositionsAroundBoss(curBoss.gx, curBoss.gy, 1, state.grid, state.miners);
                const spot = combatSpots[0] || { x: curBoss.gx, y: curBoss.gy };
                recruit.x = spot.x;
                recruit.y = spot.y;
                recruit.visualX = spot.x;
                recruit.visualY = spot.y;
                recruit.activeMoveTarget = null;
                recruit.moveCooldown = 0.2;
                recruit.isMining = true;
                recruit.targetBlock = { x: curBoss.gx, y: curBoss.gy };
                recruit.lockedEnemyId = curBoss.id;
                recruit.targetDir = curBoss.gx < spot.x ? -1 : 1;
                recruit.swingTimer = 0.4;

                state.floatTexts.push({
                  text: '🔄 REFORÇO NO COMBATE!',
                  x: spot.x * TILE_SIZE + TILE_SIZE / 2,
                  y: spot.y * TILE_SIZE - 12,
                  color: '#38bdf8',
                  opacity: 1.0,
                  vy: -20
                });
              }
            } else {
              if (typeof recruit.x !== 'number' || isNaN(recruit.x)) recruit.x = 2;
              if (typeof recruit.y !== 'number' || isNaN(recruit.y)) recruit.y = 8;
            }
          }
        }

        // C. Sincronizar mineradores com a aplicação (apenas quando houver mudança de status ou a cada 10s)
        const statusSig = state.miners.map(m => `${m.id}:${m.status}:${Math.round(m.durability ?? 100)}`).join('|');
        if (statusSig !== state.lastMinersStatusSig || !state.lastMinersUiEmit || now - state.lastMinersUiEmit > 10000) {
          state.lastMinersStatusSig = statusSig;
          state.lastMinersUiEmit = now;
          callbacksRef.current.onMinersChange?.(state.miners.map(m => ({ ...m })));
        }
      }

      // Emissão periódica de estatísticas da rodada e previsão dinâmica do mapa (a cada 2.5s)
      if (!state.lastStatsEmit || now - state.lastStatsEmit > 2500) {
        state.lastStatsEmit = now;
        let remHp = 0;
        for (let k in state.hpMap) remHp += state.hpMap[k];

        let activeDps = 0;
        state.miners.forEach(m => {
          if (m.status === 'work') {
            const swingPerSec = (m.speed * 0.9) / 0.85;
            const critMult = m.classId === 'brute' ? 1.28 : 1.0;
            const weaponPower = m.equippedGear?.weapon?.powerBonus || 0;
            activeDps += (m.power + weaponPower) * critMult * swingPerSec;
          }
        });

        const estSecs = activeDps > 0 ? Math.round(remHp / activeDps) : 0;
        callbacksRef.current.onStatsUpdate?.({
          remainingHp: remHp,
          totalHp: state.totalMapHp || remHp,
          teamDps: parseFloat(activeDps.toFixed(1)),
          estimatedSeconds: estSecs,
          minerStats: { ...state.minerStats }
        });
      }

    } catch (loopErr) {
      console.error('Erro no loop do jogo (capturado com segurança):', loopErr);
    } finally {
      animationId = requestAnimationFrame(gameLoop);
    }
  };

    const handleVisibilityChange = () => {
      gameStateRef.current.lastTime = performance.now();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    animationId = requestAnimationFrame(gameLoop);
    return () => {
      cancelAnimationFrame(animationId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (gameStateRef.current?.activeBossEvent) {
        returnHeroesFromBossEvent(gameStateRef.current, gameStateRef.current.activeBossEvent.bossId, callbacksRef.current?.onMinersChange);
      }
    };
  }, [mine?.id, gameSpeed, spritesReady]);

  // CONTROLE DIRETO POR ARRASTO DO MOUSE NA TORRE DE VIGIA (REGRA: "me permita arrastar com o mouse para ajustar o angulo")
  const dragStartRef = useRef(null);

  const getCanvasCoords = (clientX, clientY) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const logicalWidth = CITY_GRID_COLS * CITY_TILE_SIZE; // 1444 (cobre 100% de todo o mapa)
    const logicalHeight = CITY_GRID_ROWS * CITY_TILE_SIZE; // 1064 (cobre 100% de todo o mapa)
    return {
      x: ((clientX - rect.left) / rect.width) * logicalWidth,
      y: ((clientY - rect.top) / rect.height) * logicalHeight
    };
  };

  const handleCanvasMouseDown = (e) => {
    if (typeof window === 'undefined') return;
    const coords = getCanvasCoords(e.clientX, e.clientY);

    // MODO DE DESENHO DE BLOQUEIOS / MOVER OUTDOOR DO MAPA
    if (editorPropsRef.current.isCollisionEditorOpen) {
      if (editorPropsRef.current.collisionEditorTool === 'billboard') {
        const bCfg = window.billboardConfig || {};
        dragStartRef.current = {
          mode: 'billboard',
          startMouseX: coords.x,
          startMouseY: coords.y,
          startX: bCfg.x ?? 512,
          startY: bCfg.y ?? 32
        };
        if (canvasRef.current) canvasRef.current.style.cursor = 'grabbing';
        e.preventDefault();
        return;
      }
      const subCol = Math.max(0, Math.min(SUB_GRID_COLS - 1, Math.floor(coords.x / SUB_TILE_SIZE)));
      const subRow = Math.max(0, Math.min(SUB_GRID_ROWS - 1, Math.floor(coords.y / SUB_TILE_SIZE)));
      if (subCol >= 0 && subCol < SUB_GRID_COLS && subRow >= 0 && subRow < SUB_GRID_ROWS) {
        const shouldBlock = e.button === 2 ? false : (editorPropsRef.current.collisionEditorTool === 'block');
        isPaintingRef.current = true;
        paintActionRef.current = shouldBlock;
        lastPaintedCellRef.current = `${subCol},${subRow}`;
        setCustomObstacleCell(subCol, subRow, shouldBlock, editorPropsRef.current.collisionBrushSize || 1);
        editorPropsRef.current.onCollisionUpdated?.();
        e.preventDefault();
        return;
      }
    }
  };

  useEffect(() => {
    const handleGlobalMouseMove = (e) => {
      if (typeof window === 'undefined') return;
      const coords = getCanvasCoords(e.clientX, e.clientY);

      // Tratamento especial quando o editor de bloqueios estiver ativo
      if (editorPropsRef.current.isCollisionEditorOpen) {
        if (dragStartRef.current?.mode === 'billboard') {
          const { startMouseX, startMouseY, startX, startY } = dragStartRef.current;
          const bCfg = window.billboardConfig || {};
          const bw = bCfg.width ?? 216;
          const bh = bCfg.height ?? 122;
          const maxW = CITY_GRID_COLS * CITY_TILE_SIZE;
          const maxH = CITY_GRID_ROWS * CITY_TILE_SIZE;
          const nextX = Math.max(-20, Math.min(maxW - bw + 20, Math.round(startX + (coords.x - startMouseX))));
          const nextY = Math.max(-20, Math.min(maxH - bh + 20, Math.round(startY + (coords.y - startMouseY))));
          if (window.saveBillboardConfig) {
            window.saveBillboardConfig({ x: nextX, y: nextY });
          }
          if (canvasRef.current) canvasRef.current.style.cursor = 'grabbing';
          return;
        }
        if (editorPropsRef.current.collisionEditorTool === 'billboard') {
          if (canvasRef.current) canvasRef.current.style.cursor = 'grab';
          return;
        }

        const subCol = Math.max(0, Math.min(SUB_GRID_COLS - 1, Math.floor(coords.x / SUB_TILE_SIZE)));
        const subRow = Math.max(0, Math.min(SUB_GRID_ROWS - 1, Math.floor(coords.y / SUB_TILE_SIZE)));
        hoverCellRef.current = { subCol, subRow, x: coords.x, y: coords.y };

        if (isPaintingRef.current && subCol >= 0 && subCol < SUB_GRID_COLS && subRow >= 0 && subRow < SUB_GRID_ROWS) {
          const cellKey = `${subCol},${subRow}`;
          if (cellKey !== lastPaintedCellRef.current) {
            lastPaintedCellRef.current = cellKey;
            setCustomObstacleCell(subCol, subRow, paintActionRef.current, editorPropsRef.current.collisionBrushSize || 1);
            editorPropsRef.current.onCollisionUpdated?.();
          }
        }
        if (canvasRef.current) {
          canvasRef.current.style.cursor = 'crosshair';
        }
        return;
      }

      // Feedback do cursor sobre John Armeiro e Dra. Íris no abrigo (somente quando visíveis e ativos)
      const isCurArmorerActive = Boolean(gameStateRef.current?.isArmorerActive);
      const isCurIrisActive = Boolean(gameStateRef.current?.isIrisActive);
      const curLvl = gameStateRef.current?.shelterLevel || 1;
      const curIrisPos = getShelterSpecialistPos(curLvl, 'iris');
      const curArmorerPos = getShelterSpecialistPos(curLvl, 'armorer');
      const distArmorer = Math.hypot(coords.x - curArmorerPos.x, coords.y - curArmorerPos.y);
      const distIris = Math.hypot(coords.x - curIrisPos.x, coords.y - curIrisPos.y);
      if ((isCurArmorerActive && distArmorer < 38) || (isCurIrisActive && distIris < 38)) {
        if (canvasRef.current) canvasRef.current.style.cursor = 'pointer';
        return;
      }

      // Feedback do cursor sobre heróis no mapa ou nos leitos
      const isOverHero = findHeroAtCanvasCoords(coords) !== null;
      if (canvasRef.current) {
        canvasRef.current.style.cursor = isOverHero ? 'pointer' : 'default';
      }
    };

    const handleGlobalMouseUp = () => {
      if (isPaintingRef.current) {
        isPaintingRef.current = false;
        lastPaintedCellRef.current = null;
      }
      if (dragStartRef.current) {
        dragStartRef.current = null;
        if (typeof window !== 'undefined') {
          window.isDraggingTowerTop = false;
        }
        if (canvasRef.current && canvasRef.current.style.cursor === 'grabbing') {
          canvasRef.current.style.cursor = 'grab';
        }
      }
    };

    window.addEventListener('mousemove', handleGlobalMouseMove);
    window.addEventListener('mouseup', handleGlobalMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleGlobalMouseMove);
      window.removeEventListener('mouseup', handleGlobalMouseUp);
    };
  }, []);

  const findHeroAtCanvasCoords = (coords) => {
    const state = gameStateRef.current;
    if (!state?.miners?.length) return null;

    let closest = null;
    let minDist = Infinity;

    // 1. Heróis ativos no mapa de combate
    for (const m of state.miners) {
      if (m.status === 'house' || m.status === 'reserve' || m.status === 'sleep') continue;
      const rx = m.visualX !== undefined ? m.visualX : m.x;
      const ry = m.visualY !== undefined ? m.visualY : m.y;
      const mx = rx * CITY_TILE_SIZE + CITY_TILE_SIZE / 2;
      const my = ry * CITY_TILE_SIZE + CITY_TILE_SIZE / 2;
      const d = Math.hypot(coords.x - mx, coords.y - my);
      if (d < 34 && d < minDist) {
        minDist = d;
        closest = m;
      }
    }
    if (closest) return closest;

    // 2. Heróis em recuperação nos leitos da enfermaria
    const curLvl = state.shelterLevel || 1;
    const beds = BASE_HOSPITAL_BEDS_TIERS[curLvl] || BASE_HOSPITAL_BEDS_TIERS[1];
    const recovering = state.miners.filter(m => m.status === 'house');
    const bedScaleX = (CITY_GRID_COLS * CITY_TILE_SIZE) / 1140;
    const bedScaleY = (CITY_GRID_ROWS * CITY_TILE_SIZE) / 836;
    for (let i = 0; i < beds.length; i++) {
      const patient = recovering[i];
      if (!patient) continue;
      const bx = Math.round(beds[i].x * bedScaleX);
      const by = Math.round(beds[i].y * bedScaleY);
      const d = Math.hypot(coords.x - bx, coords.y - by);
      if (d < 32 && d < minDist) {
        minDist = d;
        closest = patient;
      }
    }

    return closest;
  };

  const handleCanvasClick = (e) => {
    if (!canvasRef.current) return;
    if (editorPropsRef.current.isCollisionEditorOpen) return;

    const coords = getCanvasCoords(e.clientX, e.clientY);
    const curLvl = gameStateRef.current?.shelterLevel || 1;
    const curIrisPos = getShelterSpecialistPos(curLvl, 'iris');
    const curArmorerPos = getShelterSpecialistPos(curLvl, 'armorer');

    // 1. Clique próximo ao John Armeiro (Sala de Armas)
    const distArmorer = Math.hypot(coords.x - curArmorerPos.x, coords.y - curArmorerPos.y);
    if (distArmorer < 38) {
      callbacksRef.current.onOpenArmorerHire?.();
      return;
    }

    // 2. Clique próximo à Dra. Íris (Enfermaria / Leitos)
    const distIris = Math.hypot(coords.x - curIrisPos.x, coords.y - curIrisPos.y);
    if (distIris < 38) {
      callbacksRef.current.onOpenHouseModal?.();
      return;
    }

    // 3. Clique em um herói no mapa ou nos leitos -> destaca na Equipe de Sobreviventes
    const clickedHero = findHeroAtCanvasCoords(coords);
    if (clickedHero) {
      callbacksRef.current.onSelectHero?.(clickedHero.id);
    }
  };

  return (
    <div className={`relative inline-flex items-center justify-center ${
      isFullPageMap 
        ? 'w-full h-full max-w-full max-h-screen rounded-none border-0 ring-0 shadow-none bg-slate-950 overflow-hidden' 
        : 'border-4 border-amber-950/60 rounded-3xl overflow-hidden shadow-[0_0_90px_rgba(0,0,0,0.95)] bg-slate-950 ring-2 ring-amber-500/20 max-h-[calc(100vh-16px)] max-w-full'
    }`}>
      <canvas 
        ref={canvasRef} 
        className={`block select-none ${
          isFullPageMap 
            ? 'w-full h-full max-w-full max-h-screen object-contain' 
            : 'max-w-full max-h-[calc(100vh-24px)] w-auto h-auto object-contain'
        }`}
        onClick={handleCanvasClick}
        onMouseDown={handleCanvasMouseDown}
        onContextMenu={(e) => {
          if (editorPropsRef.current.isCollisionEditorOpen) e.preventDefault();
        }}
      />

      {/* BARRA FLUTUANTE DE DESENHO DE BLOQUEIOS DO MAPA */}
      {isCollisionEditorOpen && (
        <div className={`absolute ${toolbarDock === 'top' ? 'top-2' : 'bottom-2'} left-1/2 -translate-x-1/2 z-40 w-[96%] max-w-4xl pointer-events-auto transition-all`}>
          <MapCollisionEditorToolbar
            isOpen={isCollisionEditorOpen}
            onClose={() => callbacksRef.current.onCloseCollisionEditor?.()}
            tool={collisionEditorTool}
            onSelectTool={(t) => callbacksRef.current.onSelectCollisionTool?.(t)}
            brushSize={collisionBrushSize}
            onSelectBrushSize={(s) => callbacksRef.current.onSelectBrushSize?.(s)}
            showGrid={showCollisionGrid}
            onToggleGrid={() => callbacksRef.current.onToggleCollisionGrid?.()}
            showCoordinates={showCollisionCoordinates}
            onToggleCoordinates={() => callbacksRef.current.onToggleCollisionCoordinates?.()}
            onReset={() => callbacksRef.current.onResetCollision?.()}
            onBlockAll={() => {
              blockAllCustomObstacles();
              callbacksRef.current.onCollisionUpdated?.();
            }}
            onClearAll={() => {
              clearAllCustomObstacles();
              callbacksRef.current.onCollisionUpdated?.();
            }}
            dockPosition={toolbarDock}
            onToggleDock={() => setToolbarDock(d => d === 'top' ? 'bottom' : 'top')}
            isFullPage={isFullPageMap}
            onToggleFullPage={onToggleFullPage}
            blockedCount={getActiveObstaclesCount()}
            totalCells={TOTAL_SUB_CELLS}
          />
        </div>
      )}

      {bossRemainingSeconds !== null && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 pointer-events-none rounded-xl border border-red-500/60 bg-red-950/90 px-4 py-2 text-center shadow-[0_0_18px_rgba(239,68,68,0.45)]">
          <div className="text-[10px] font-bold tracking-widest text-red-300">BOSS • TEMPO DO EVENTO</div>
          <div className="font-mono text-xl font-black text-white tabular-nums">
            {String(Math.floor(bossRemainingSeconds / 60)).padStart(2, '0')}:{String(bossRemainingSeconds % 60).padStart(2, '0')}
          </div>
        </div>
      )}

      {/* REGRA OFICIAL DO USUÁRIO: "ALERTA DE BOSS", "deve ficar bem no meio do mapa", "poem uma sombra vermelha", "PISCANDO UMAS 4 VEZES" */}
      {bossAlert && (
        <div 
          key={bossAlertKey}
          className="absolute inset-0 z-40 pointer-events-none select-none flex items-center justify-center"
        >
          <div 
            className="boss-alert-flashing relative flex flex-col items-center justify-center"
            onAnimationEnd={() => setBossAlert(false)}
          >
            {/* Brilho e sombra ambiental vermelha profunda no fundo */}
            <div className="absolute w-[120%] h-[120%] rounded-full bg-red-600/35 blur-3xl pointer-events-none" />

            {/* Emblema Oficial com Sombra Vermelha Intensa */}
            <img 
              src="/enemies/boss_alert.png" 
              alt="Alerta de Boss" 
              className="relative w-[340px] md:w-[420px] max-w-[85vw] h-auto object-contain select-none pointer-events-none"
              style={{
                filter: 'drop-shadow(0 0 25px rgba(239, 68, 68, 0.95)) drop-shadow(0 0 55px rgba(220, 38, 38, 0.85)) drop-shadow(0 12px 24px rgba(153, 27, 27, 0.9))'
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default React.memo(GameBoard);
