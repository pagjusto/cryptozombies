// Módulo de Renderização de Caverna, Rochas com Veios e Bonecos de Cada Classe
import { 
  GRID_COLS, 
  GRID_ROWS, 
  TILE_SIZE 
} from '../data/minersData';
import { characterSpriteManager } from './characterSprites';
import {
  drawBombBot,
  drawViking,
  drawFrogNinja,
  drawWitch,
  drawVampire,
  drawGolem,
  drawPirate,
  drawCowboy,
  drawFairy,
  drawBallerina,
  drawSpiderman,
  drawBatman,
  drawExecutive,
  drawRosterHero,
  drawArmorerCharacter
} from './characterRenderers';
export { drawArmorerCharacter };
import { HERO_ROSTER, WEAPON_CATALOG, getHeroById, getWeaponById, getRarityConfig } from '../data/heroRoster';

// ============================================================================
// CITY SURVIVAL MAP & CANYON MAP IMAGE MANAGERS
// ============================================================================
let cityBgImg = null;
let cityBgLoaded = false;
let cityMapImages = { 1: null, 2: null, 3: null };
let cityMapsLoaded = { 1: false, 2: false, 3: false };
let billboardImg = null;
let billboardLoaded = false;
let billboardShadowCanvas = null;

export const DEFAULT_BILLBOARD_CONFIG = {
  // Posição e dimensões do outdoor no gramado norte (escalado para mapa 1444x1064)
  x: 649,
  y: 41,
  width: 274,
  height: 155,

  // Sombra Projetada no Solo (Calibrada pelo Usuário em 2026-11-20)
  // REGRA OFICIAL DO USUÁRIO: "sombra do outdor esta redondaa quando deveria refletir a forma do outdor retangular"
  shadowSkewX: -0.52,
  shadowSkewY: 0.24,
  shadowScaleX: 1.08,
  shadowScaleY: 0.74,
  shadowRotDeg: -7,
  shadowOffsetX: 29,
  shadowOffsetY: 106,
  shadowOpacity: 0.60,
  shadowBlur: 0,
  
  // Sombra de contato nos pés metálicos
  footShadowOpacity: 0.85
};

export const billboardConfig = { ...DEFAULT_BILLBOARD_CONFIG };

if (typeof window !== 'undefined') {
  try {
    const saved = localStorage.getItem('crypto_zombies_billboard_calibration_v2');
    if (saved) {
      Object.assign(billboardConfig, JSON.parse(saved));
    }
  } catch (e) {}
  window.billboardConfig = billboardConfig;

  window.saveBillboardConfig = (cfg) => {
    Object.assign(window.billboardConfig, cfg);
    try {
      localStorage.setItem('crypto_zombies_billboard_calibration_v2', JSON.stringify(window.billboardConfig));
    } catch (e) {}
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('cryptozombies_billboard_config_updated', { detail: window.billboardConfig }));
    }
    return window.billboardConfig;
  };

  window.resetBillboardConfig = () => {
    Object.assign(window.billboardConfig, DEFAULT_BILLBOARD_CONFIG);
    try {
      localStorage.removeItem('crypto_zombies_billboard_calibration_v2');
    } catch (e) {}
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('cryptozombies_billboard_config_updated', { detail: window.billboardConfig }));
    }
    return window.billboardConfig;
  };
}
let canyonBgImg = null;
let canyonBgLoaded = false;
let userFogImg = null;
let userFogLoaded = false;

export function initUserFog(onLoaded) {
  if (userFogLoaded && userFogImg) {
    if (onLoaded) onLoaded();
    return;
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = '/user_fog.avif';
  img.onload = () => {
    userFogImg = img;
    userFogLoaded = true;
    if (onLoaded) onLoaded();
  };
  img.onerror = () => {
    console.warn('user_fog.avif não carregado, usando névoa procedural');
  };
}

export function initBillboard(onLoaded) {
  if (billboardLoaded && billboardImg) {
    if (onLoaded) onLoaded();
    return;
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = `/assets/billboard.png?v=1`;
  img.onload = () => {
    billboardImg = img;
    billboardLoaded = true;

    // Pré-renderiza a silhueta retangular oficial do outdoor (com blur já pré-assado uma única vez)
    try {
      const sCanvas = document.createElement('canvas');
      const w = img.naturalWidth || 633;
      const h = img.naturalHeight || 534;
      sCanvas.width = w;
      sCanvas.height = h;
      const sCtx = sCanvas.getContext('2d');
      if (sCtx) {
        sCtx.drawImage(img, 0, 0);
        sCtx.globalCompositeOperation = 'source-in';
        sCtx.fillStyle = 'rgba(6, 20, 8, 0.72)';
        sCtx.fillRect(0, 0, w, h);

        // Pré-aplica o blur suave no offscreen canvas uma única vez (evita ctx.filter a 60fps)
        const blurCanvas = document.createElement('canvas');
        blurCanvas.width = w;
        blurCanvas.height = h;
        const bCtx = blurCanvas.getContext('2d');
        if (bCtx) {
          if (bCtx.filter !== undefined) bCtx.filter = 'blur(2px)';
          bCtx.drawImage(sCanvas, 0, 0);
          billboardShadowCanvas = blurCanvas;
        } else {
          billboardShadowCanvas = sCanvas;
        }
      }
    } catch (e) {}

    if (onLoaded) onLoaded();
  };
  img.onerror = () => {
    console.error('Falha ao carregar /assets/billboard.png');
  };
}

// Configuração Oficial da Torre de Vigia e de sua Sombra Projetada (Calibrada pelo Usuário)
// REGRA OFICIAL DO USUÁRIO: A FRENTE DA TORRE É A PERNA DO MEIO (e deve deitar sentido a frente / Sul).
export const DEFAULT_TOWER_CONFIG = {
  topDeltaX: -5,
  topDeltaY: 17,
  scaleX: -1.5,
  scaleY: 1.18,
  rotDeg: 0.4,
  yawDeg: -180,
  offsetX: -27,
  offsetY: -15,

  shadowRotDeg: -35.5,
  shadowYawDeg: 4,
  shadowSkewX: -1.06,
  shadowSkewY: -0.5,
  shadowLength: 0.95,
  shadowScaleX: 1,
  shadowScaleY: 1,
  shadowOpacity: 0.85,
  shadowOffsetX: -24,
  shadowOffsetY: -8,

  leanSouth: 0.35,
  leanFront: 0.8,
  levelSides: -0.01,
  leanSides: 0.025,
  skewY: -0.01,
  skewX: 0.025
};

export const towerTiltConfig = { ...DEFAULT_TOWER_CONFIG };

if (typeof window !== 'undefined') {
  try {
    const saved = localStorage.getItem('crypto_zombies_tower_calibration_v2');
    if (saved) {
      Object.assign(towerTiltConfig, JSON.parse(saved));
    }
  } catch (e) {}
  window.towerTiltConfig = towerTiltConfig;

  window.saveTowerConfig = (cfg) => {
    Object.assign(window.towerTiltConfig, cfg);
    try {
      localStorage.setItem('crypto_zombies_tower_calibration_v2', JSON.stringify(window.towerTiltConfig));
    } catch (e) {}
    return window.towerTiltConfig;
  };

  window.resetTowerConfig = () => {
    Object.assign(window.towerTiltConfig, DEFAULT_TOWER_CONFIG);
    try {
      localStorage.removeItem('crypto_zombies_tower_calibration_v2');
    } catch (e) {}
    return window.towerTiltConfig;
  };
}

let sirenTowerImg = null;
let sirenTowerLoaded = false;
let sirenTowerShadowCanvas = null;
let sirenTowerShadedCanvas = null;

export function initSirenTower(onLoaded) {
  if (sirenTowerLoaded && sirenTowerImg) {
    if (onLoaded) onLoaded();
    return;
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = '/structures/siren_tower.png';
  img.onload = () => {
    sirenTowerImg = img;
    sirenTowerLoaded = true;

    const w = img.naturalWidth || 682;
    const h = img.naturalHeight || 1024;

    // 1. Pré-renderiza a silhueta da torre inteira para a sombra projetada no solo
    try {
      const sCanvas = document.createElement('canvas');
      sCanvas.width = w;
      sCanvas.height = h;
      const sCtx = sCanvas.getContext('2d');
      if (sCtx) {
        sCtx.drawImage(img, 0, 0);
        sCtx.globalCompositeOperation = 'source-in';
        sCtx.fillStyle = 'rgba(6, 20, 8, 0.68)';
        sCtx.fillRect(0, 0, w, h);
        sirenTowerShadowCanvas = sCanvas;
      }
    } catch (e) {}

    // 2. Pré-renderiza a torre com iluminação volumétrica própria (Sol no Noroeste, sombra no Sudeste/face direita)
    try {
      const shCanvas = document.createElement('canvas');
      shCanvas.width = w;
      shCanvas.height = h;
      const shCtx = shCanvas.getContext('2d');
      if (shCtx) {
        shCtx.drawImage(img, 0, 0);
        shCtx.globalCompositeOperation = 'source-atop'; // Aplica iluminação estritamente nos pixels da torre
        const grad = shCtx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.12)'); // Face noroeste/esquerda iluminada pelo sol
        grad.addColorStop(0.35, 'rgba(0, 0, 0, 0)');
        grad.addColorStop(0.70, 'rgba(0, 10, 0, 0.14)');
        grad.addColorStop(1.0, 'rgba(0, 15, 0, 0.32)'); // Face sudeste/direita sombreada
        shCtx.fillStyle = grad;
        shCtx.fillRect(0, 0, w, h);
        sirenTowerShadedCanvas = shCanvas;
      }
    } catch (e) {}

    if (onLoaded) onLoaded();
  };
  img.onerror = () => {
    console.error('Falha ao carregar /structures/siren_tower.png');
  };
}

export function initCityMap(onLoaded) {
  initBillboard();
  initUserFog();
  initSirenTower();

  const mapSources = {
    1: `/city_map_lvl1.webp?v=8`,
    2: `/city_map_lvl2.webp?v=8`,
    3: `/city_map_lvl3.webp?v=8`
  };

  [1, 2, 3].forEach((lvl) => {
    if (cityMapsLoaded[lvl] && cityMapImages[lvl]) {
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = mapSources[lvl];
    img.onload = () => {
      cityMapImages[lvl] = img;
      cityMapsLoaded[lvl] = true;
      if (lvl === 1) {
        cityBgImg = img;
        cityBgLoaded = true;
      }
      if (onLoaded) onLoaded();
    };
    img.onerror = () => {
      if (lvl === 1) {
        // Fallback para /city_map.webp
        const fallbackImg = new Image();
        fallbackImg.crossOrigin = 'anonymous';
        fallbackImg.src = `/city_map.webp?v=3`;
        fallbackImg.onload = () => {
          cityMapImages[1] = fallbackImg;
          cityMapsLoaded[1] = true;
          cityBgImg = fallbackImg;
          cityBgLoaded = true;
          if (onLoaded) onLoaded();
        };
        fallbackImg.onerror = () => {
          console.error('Falha ao carregar /city_map.webp');
          initCanyonMap(onLoaded);
        };
      }
    };
  });
}

export function initCanyonMap(onLoaded) {
  if (canyonBgLoaded && canyonBgImg) {
    if (onLoaded) onLoaded();
    return;
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = `/canyon_mine_map.png?v=1`;
  img.onload = () => {
    canyonBgImg = img;
    canyonBgLoaded = true;
    if (onLoaded) onLoaded();
  };
  img.onerror = () => {
    console.error('Falha ao carregar /canyon_mine_map.png');
  };
}

// 1. Chão do Mapa: Cidade de Sobrevivência Zumbi em Alta Definição (Evolui com o Nível do Abrigo)
export function drawContinuousCaveFloor(ctx, width, height, mine, now, isBossAlive = false, houseVisualTier = null, skipSirenTower = false) {
  if ((!cityBgImg || !cityMapsLoaded[1]) && typeof window !== 'undefined') {
    initCityMap();
  }

  // Identifica o nível do abrigo (Nível 1 = 5 leitos, Nível 2 = 10 leitos, Nível 3 = 15 leitos)
  let level = 1;
  if (houseVisualTier) {
    if (typeof houseVisualTier === 'number') level = houseVisualTier;
    else if (houseVisualTier.level) level = houseVisualTier.level;
    else if (houseVisualTier.slots >= 15) level = 3;
    else if (houseVisualTier.slots >= 10) level = 2;
    else level = 1;
  } else if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('crypto_miners_house');
      if (saved === 'advanced' || saved === 'mansion' || saved === 'palace' || saved === 'legendary') level = 3;
      else if (saved === 'reinforced' || saved === 'luxury') level = 2;
      else level = 1;
    } catch (e) {}
  }
  level = Math.max(1, Math.min(3, level));

  const targetMapImg = (cityMapsLoaded[level] && cityMapImages[level])
    ? cityMapImages[level]
    : ((cityMapsLoaded[1] && cityMapImages[1]) ? cityMapImages[1] : (cityBgLoaded && cityBgImg ? cityBgImg : null));

  // 1. Prioridade Oficial: Mapa da Cidade de Sobrevivência Zumbi no Nível Correspondente
  if (targetMapImg) {
    // Pré-renderiza o mapa de fundo + brilho solar em um offscreen canvas 1:1 (elimina downscale + fillRect gradiente a 60fps)
    const cacheKey = `${targetMapImg.src}_${width}x${height}`;
    if (!drawContinuousCaveFloor._bgCache || drawContinuousCaveFloor._bgCacheKey !== cacheKey) {
      if (typeof document !== 'undefined') {
        const bgCanvas = document.createElement('canvas');
        bgCanvas.width = width;
        bgCanvas.height = height;
        const bCtx = bgCanvas.getContext('2d');
        if (bCtx) {
          bCtx.drawImage(targetMapImg, 0, 0, width, height);
          const g = bCtx.createRadialGradient(width * 0.5, height * 0.3, 80, width * 0.5, height * 0.3, width * 0.85);
          g.addColorStop(0, 'rgba(255, 255, 230, 0.05)');
          g.addColorStop(1, 'rgba(0, 0, 0, 0)');
          bCtx.fillStyle = g;
          bCtx.fillRect(0, 0, width, height);
          // Vinheta suave pré-aplicada no fundo (elimina segundo fillRect de tela cheia no GameBoard)
          const vig = bCtx.createRadialGradient(
            width / 2, height / 2, width * 0.40,
            width / 2, height / 2, width * 0.75
          );
          vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
          vig.addColorStop(1, 'rgba(15, 23, 42, 0.22)');
          bCtx.fillStyle = vig;
          bCtx.fillRect(0, 0, width, height);
          drawContinuousCaveFloor._bgCache = bgCanvas;
          drawContinuousCaveFloor._bgCacheKey = cacheKey;
        }
      }
    }

    if (drawContinuousCaveFloor._bgCache) {
      ctx.drawImage(drawContinuousCaveFloor._bgCache, 0, 0);
    } else {
      ctx.drawImage(targetMapImg, 0, 0, width, height);
    }

    // 1.1 OUTDOOR / BILLBOARD VETORIZADO "CRYPTOZOMBIES" & SOMBRA RETANGULAR PROJETADA
    drawBillboard(ctx, now);

    // 1.2 TORRE DE VIGIA E ALARME DE SIRENE (quando não estiver em modo depth-sort 2.5D no GameBoard)
    if (!skipSirenTower) {
      drawSirenTower(ctx, now, isBossAlive);
    }
    return;
  }

  // 2. Fallback enquanto a imagem carrega
  if (canyonBgLoaded && canyonBgImg) {
    ctx.drawImage(canyonBgImg, 0, 0, width, height);
    return;
  }

  // 3. Fallback gradiente de cor verde/terra
  ctx.fillStyle = mine?.bgFloor || '#4d6836';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = mine?.bgFloorAlt || '#0f172a';
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const px = c * TILE_SIZE;
      const py = r * TILE_SIZE;
      if ((c * 7 + r * 13) % 5 === 0) {
        ctx.beginPath();
        ctx.ellipse(px + 24, py + 24, 16, 10, 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Trilho de mineração rústico
  const railY = 5 * TILE_SIZE + 24;
  for (let x = 0; x < width; x += 22) {
    ctx.fillStyle = '#3e2010';
    ctx.fillRect(x, railY - 12, 10, 24);
    ctx.fillStyle = '#1c0d06';
    ctx.fillRect(x + 1, railY - 11, 8, 2);
    ctx.fillStyle = '#78716c';
    ctx.fillRect(x + 2, railY - 8, 2, 2);
    ctx.fillRect(x + 2, railY + 6, 2, 2);
  }

  const steelGrad = ctx.createLinearGradient(0, railY - 7, 0, railY + 8);
  steelGrad.addColorStop(0, '#57534e');
  steelGrad.addColorStop(0.5, '#d6d3d1');
  steelGrad.addColorStop(1, '#292524');

  ctx.fillStyle = steelGrad;
  ctx.fillRect(0, railY - 8, width, 3);
  ctx.fillRect(0, railY + 5, width, 3);
}

// 2. A Rocha Vetorial com Veios
export function drawVectorCartoonRock(ctx, x, y, size, oreType, mine, hpRatio, now) {
  ctx.save();
  ctx.translate(x, y);

  const scale = size / 52;
  ctx.scale(scale, scale);

  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
  ctx.beginPath();
  ctx.ellipse(26, 47, 22, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  let cTop = '#525761';
  let cMid = '#3b3f47';
  let cDark = '#25272d';
  let cDeep = '#181a1e';
  let cLine = '#0c0d0f';

  if (mine.id === 'emerald') {
    cTop = '#3f5249';
    cMid = '#283832';
    cDark = '#17241f';
  } else if (mine.id === 'volcano') {
    cTop = '#4e3d3d';
    cMid = '#382a2a';
    cDark = '#241717';
  } else if (mine.id === 'diamond') {
    cTop = '#414d57';
    cMid = '#2a353e';
    cDark = '#182026';
  }

  if (oreType === 'bedrock') {
    cTop = '#33373e';
    cMid = '#23252a';
    cDark = '#141518';
  }

  ctx.lineJoin = 'miter';
  ctx.miterLimit = 2;

  // Face frontal inferior
  ctx.fillStyle = cDeep;
  ctx.strokeStyle = cLine;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(6, 26);
  ctx.lineTo(4, 38);
  ctx.lineTo(16, 48);
  ctx.lineTo(25, 48);
  ctx.lineTo(29, 39);
  ctx.lineTo(40, 47);
  ctx.lineTo(46, 42);
  ctx.lineTo(50, 31);
  ctx.lineTo(44, 21);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Faceta esquerda
  ctx.fillStyle = cDark;
  ctx.beginPath();
  ctx.moveTo(6, 26);
  ctx.lineTo(16, 38);
  ctx.lineTo(25, 38);
  ctx.lineTo(25, 48);
  ctx.lineTo(16, 48);
  ctx.lineTo(4, 38);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Faceta direita
  ctx.fillStyle = cDark;
  ctx.beginPath();
  ctx.moveTo(29, 39);
  ctx.lineTo(40, 34);
  ctx.lineTo(46, 34);
  ctx.lineTo(46, 42);
  ctx.lineTo(40, 47);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Platô superior
  ctx.fillStyle = cMid;
  ctx.beginPath();
  ctx.moveTo(9, 27);
  ctx.lineTo(17, 21);
  ctx.lineTo(24, 23);
  ctx.lineTo(24, 15);
  ctx.lineTo(32, 18);
  ctx.lineTo(41, 23);
  ctx.lineTo(48, 22);
  ctx.lineTo(45, 32);
  ctx.lineTo(39, 34);
  ctx.lineTo(29, 39);
  ctx.lineTo(25, 38);
  ctx.lineTo(16, 38);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = cTop;
  ctx.beginPath();
  ctx.moveTo(10, 27);
  ctx.lineTo(17, 22);
  ctx.lineTo(23, 24);
  ctx.lineTo(23, 36);
  ctx.lineTo(16, 36);
  ctx.closePath();
  ctx.fill();

  // Pico superior
  ctx.fillStyle = cMid;
  ctx.beginPath();
  ctx.moveTo(17, 21);
  ctx.lineTo(17, 12);
  ctx.lineTo(25, 9);
  ctx.lineTo(25, 23);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = cTop;
  ctx.beginPath();
  ctx.moveTo(17, 12);
  ctx.lineTo(20, 8);
  ctx.lineTo(26, 8);
  ctx.lineTo(25, 9);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = cDark;
  ctx.beginPath();
  ctx.moveTo(25, 9);
  ctx.lineTo(31, 14);
  ctx.lineTo(39, 16);
  ctx.lineTo(32, 18);
  ctx.lineTo(24, 15);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = cTop;
  ctx.beginPath();
  ctx.moveTo(29, 18);
  ctx.lineTo(38, 17);
  ctx.lineTo(36, 21);
  ctx.lineTo(27, 20);
  ctx.closePath();
  ctx.fill();

  // Lascas
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.fillRect(8, 28, 2, 4);
  ctx.fillRect(11, 26, 2, 3);

  // Minérios nos veios
  if (oreType === 'gold') {
    // Veio de Ouro Vivo
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(12, 34);
    ctx.lineTo(24, 28);
    ctx.lineTo(34, 32);
    ctx.lineTo(44, 24);
    ctx.stroke();

    const nuggets = [{ x: 18, y: 31, r: 6 }, { x: 29, y: 26, r: 7.5 }, { x: 38, y: 28, r: 6.5 }];
    nuggets.forEach(n => {
      ctx.fillStyle = '#fde047';
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(n.x - 2, n.y - 2, 2, 2);
    });
  } else if (oreType === 'crystal') {
    // Cristais de Diamante Azul
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(26, 16);
    ctx.lineTo(34, 26);
    ctx.lineTo(26, 36);
    ctx.lineTo(18, 26);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(25, 20, 2, 4);
  } else if (oreType === 'emerald') {
    // Cristais de Esmeralda Verde
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.moveTo(26, 16);
    ctx.lineTo(34, 26);
    ctx.lineTo(26, 36);
    ctx.lineTo(18, 26);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#047857';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#6ee7b7';
    ctx.fillRect(25, 20, 2, 4);
  }

  // Barra de vida
  if (hpRatio < 1 && oreType !== 'bedrock') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.9)';
    ctx.beginPath();
    ctx.roundRect(8, 48, 36, 4.5, 2);
    ctx.fill();

    ctx.fillStyle = hpRatio > 0.4 ? '#22c55e' : (hpRatio > 0.15 ? '#eab308' : '#ef4444');
    ctx.beginPath();
    ctx.roundRect(8, 48, 36 * hpRatio, 4.5, 2);
    ctx.fill();
  }

  ctx.restore();
}

// ----------------------------------------------------------------------------
// 3. BONECOS 2D DE ALTA DEFINIÇÃO (11 Classes com traço vetorial de cel-shading)
// ----------------------------------------------------------------------------
export function drawMinerCharacter(ctx, mx, my, miner, classInfo, now, swingProgress = 0, targetDir = 1, minerIndex = 0) {
  ctx.save();

  const isDownedOnGround = miner.status === 'injured' || miner.status === 'waiting_house' || Boolean(miner.injuredAwaitingRescue);
  const isWorking = miner.status === 'work' && !isDownedOnGround;
  const isPhysicallyMoving = Boolean(miner.isPhysicallyMoving);
  const isMining = miner.isMining && !isDownedOnGround && !isPhysicallyMoving;
  const bounceY = 0;
  const legAngle = isWorking && isPhysicallyMoving ? Math.sin(now * 0.014) * 5 : 0;
  const swingAngle = isMining && swingProgress > 0 ? -Math.sin(swingProgress * Math.PI) * 1.35 : 0;

  // Escala dos heróis aumentada suavemente (~15%) conforme solicitação
  const CHAR_SCALE = 1.15;

  const cid = miner.classId || 'miner';

  // Resolução do herói oficial do HERO_ROSTER e sua arma do WEAPON_CATALOG
  const rosterHero = (miner.heroId && getHeroById(miner.heroId)) 
    || HERO_ROSTER.find(h => h.classId === cid || h.id === cid)
    || HERO_ROSTER[minerIndex % HERO_ROSTER.length];
  const rosterWeapon = (miner.weaponId && getWeaponById(miner.weaponId))
    || (rosterHero && getWeaponById(rosterHero.weaponId))
    || WEAPON_CATALOG[rosterHero?.spriteIndex % WEAPON_CATALOG.length];
  const rarityConfig = getRarityConfig(miner.rarity || rosterHero?.rarity);

  // 1. Sombra Suave e Realista de Contato no Piso + Aura de Raridade
  ctx.save();
  ctx.translate(mx, my);
  ctx.scale(CHAR_SCALE, CHAR_SCALE);

  // Sombra sob os pés (ou mais larga quando caído no chão aguardando resgate)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.beginPath();
  if (isDownedOnGround) {
    ctx.ellipse(0, 12, 16, 5.2, 0, 0, Math.PI * 2);
  } else {
    ctx.ellipse(0, 14, 11, 3.6, 0, 0, Math.PI * 2);
  }
  ctx.fill();

  if (isDownedOnGround) {
    const sosPulse = 0.55 + Math.sin((now || 0) * 0.006 + minerIndex) * 0.35;
    ctx.strokeStyle = `rgba(244, 63, 94, ${sosPulse})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 12, 18, 6.4, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Aura Radiante Oficial da Raridade AO REDOR do corpo do herói (cacheada em offscreen canvas para 60fps liso)
  if (rarityConfig.hasBorderColor !== false && rarityConfig.auraColor && rarityConfig.auraColor !== 'transparent') {
    const pulse = 0.94 + Math.sin(now * 0.005 + minerIndex * 1.3) * 0.06;
    const auraColor = rarityConfig.color;
    const auraCache = (drawMinerCharacter._bodyAuraCache = drawMinerCharacter._bodyAuraCache || new Map());
    let bCanvas = auraCache.get(auraColor);
    if (!bCanvas && typeof document !== 'undefined') {
      bCanvas = document.createElement('canvas');
      bCanvas.width = 72; bCanvas.height = 72;
      const bCtx = bCanvas.getContext('2d');
      if (bCtx) {
        const bg = bCtx.createRadialGradient(36, 36, 4, 36, 36, 34);
        bg.addColorStop(0, `${auraColor}a6`);
        bg.addColorStop(0.42, `${auraColor}66`);
        bg.addColorStop(0.72, `${auraColor}26`);
        bg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        bCtx.fillStyle = bg;
        bCtx.fillRect(0, 0, 72, 72);
      }
      auraCache.set(auraColor, bCanvas);
    }

    if (bCanvas) {
      // Aura luminosa envolvendo o corpo inteiro do herói (sem círculo/anel no chão)
      ctx.drawImage(bCanvas, -28 * pulse, -8 - 32 * pulse, 56 * pulse, 64 * pulse);
    }
  }

  ctx.restore();

  ctx.translate(mx, my + bounceY);
  ctx.scale(CHAR_SCALE, CHAR_SCALE);

  // 2. Corpo e Equipamento do Personagem (com suporte a espelhamento de direção ou deitado no chão se ferido)
  ctx.save();
  if (isDownedOnGround) {
    const breath = Math.sin((now || 0) * 0.004 + minerIndex) * 0.7;
    ctx.translate(0, 8 + breath);
    ctx.rotate(-Math.PI / 2);
  } else if (targetDir < 0) {
    ctx.scale(-1, 1);
  }

  // Se o herói for do HERO_ROSTER, renderiza com seu sprite e arma dedicada (animação de tiro estilo Pirata)
  if (rosterHero) {
    drawRosterHero(ctx, rosterHero, rosterWeapon, now, swingAngle, legAngle, swingProgress, isMining);
  } else {
    // Fallback legado
    switch (cid) {
      case 'miner':
        drawBombBot(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'brute':
        drawViking(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'goblin':
        drawFrogNinja(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'engineer':
        drawWitch(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'mage':
        drawVampire(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'legendary':
        drawGolem(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'pirate':
        drawPirate(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'cowboy':
        drawCowboy(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'fairy':
      case 'ballerina':
        drawFairy(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'spiderman':
        drawSpiderman(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      case 'executive':
      case 'batman':
        drawExecutive(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
      default:
        drawBombBot(ctx, now, swingAngle, legAngle, swingProgress, isMining);
        break;
    }
  }

  ctx.restore(); // Fecha ctx.scale(-1, 1)

  // 4. Balão de Sono Zzz (não espelhado)
  if (miner.status === 'sleep') {
    const floatY = Math.sin(now * 0.005) * 3;
    ctx.font = 'bold 12px var(--font-arcade, monospace)';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.fillText('Zzz', 17, -33 + floatY);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('Zzz', 16, -34 + floatY);
  }

  // 5. Barra de Estamina Nítida com Contorno Escuro (oculta para especialistas estacionados e heróis nos leitos)
  const hasValidStamina = Number.isFinite(miner.currentStamina) && Number.isFinite(miner.maxStamina) && miner.maxStamina > 0;
  if (miner.status !== 'stationed' && miner.status !== 'house' && !miner.hideStatusBar && hasValidStamina) {
    const barW = 32;
    const barH = 5;
    const pct = Math.max(0, Math.min(1, miner.currentStamina / miner.maxStamina));

    ctx.fillStyle = 'rgba(0, 0, 0, 0.9)';
    ctx.beginPath();
    ctx.roundRect(-barW / 2 - 1, -42, barW + 2, barH + 2, 2.5);
    ctx.fill();

    ctx.fillStyle = pct > 0.4 ? '#22c55e' : (pct > 0.15 ? '#f59e0b' : '#ef4444');
    ctx.beginPath();
    ctx.roundRect(-barW / 2, -41, barW * pct, barH, 2);
    ctx.fill();
  }

  // 6. Estrelas de Fusão do Herói (★) exibidas acima da barra
  const stars = miner.stars || 1;
  if (stars > 1) {
    ctx.font = 'bold 9px var(--font-arcade, monospace)';
    ctx.textAlign = 'center';
    const starStr = '★'.repeat(stars);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.fillText(starStr, 1, -46);
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(starStr, 0, -47);
  }

  // 7. Cruz vermelha piscando sobre heróis feridos aguardando resgate
  if (isDownedOnGround) {
    const blink = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin((now || 0) * 0.008 + minerIndex));
    ctx.save();
    ctx.globalAlpha = blink;
    ctx.translate(0, -14);
    ctx.shadowColor = 'rgba(239, 68, 68, 0.9)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-1.8, -4.8, 3.6, 9.6);
    ctx.fillRect(-4.8, -1.8, 9.6, 3.6);
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Renderiza uma suave e elegante névoa verde rasteira sobre o mapa enquanto o Boss estiver vivo.
 * Ondulações contínuas de margem a margem, sem cortes, sem costuras e sem formas geométricas duras.
 * Dissipa-se naturalmente quando o Boss é derrotado.
 */
export function drawBossGreenFog(ctx, width, height, opacity, now, bossEnemy) {
  if (!opacity || opacity <= 0.005) return;

  ctx.save();
  const baseAlpha = Math.min(1, Math.max(0, opacity));

  // 1. Tonalidade atmosférica ambiente suave em verde biológico/tóxico
  const ambientGrad = ctx.createLinearGradient(0, 0, 0, height);
  ambientGrad.addColorStop(0, 'rgba(16, 185, 129, 0.06)');
  ambientGrad.addColorStop(0.40, 'rgba(34, 197, 94, 0.08)');
  ambientGrad.addColorStop(0.75, 'rgba(21, 128, 61, 0.12)');
  ambientGrad.addColorStop(1, 'rgba(74, 222, 128, 0.18)'); // Base rasteira suavemente iluminada
  ctx.fillStyle = ambientGrad;
  ctx.globalAlpha = baseAlpha;
  ctx.fillRect(0, 0, width, height);

  // 2. Lençóis contínuos de névoa rasteira ondulando pelo chão (de margem a margem, sem cortes)
  const time = now * 0.0006;
  const layers = [
    { yRatio: 0.50, hRatio: 0.35, speed: 1.0, colorMid: 'rgba(74, 222, 128, 0.12)', colorBase: 'rgba(34, 197, 94, 0.16)' },
    { yRatio: 0.65, hRatio: 0.30, speed: -0.7, colorMid: 'rgba(34, 197, 94, 0.14)', colorBase: 'rgba(21, 128, 61, 0.18)' },
    { yRatio: 0.78, hRatio: 0.22, speed: 1.3, colorMid: 'rgba(132, 204, 22, 0.15)', colorBase: 'rgba(74, 222, 128, 0.20)' }
  ];

  layers.forEach((layer, lIdx) => {
    ctx.save();
    const yStart = height * layer.yRatio;
    const bandHeight = height * layer.hRatio;
    const waveOffset = time * layer.speed + lIdx * 2.0;

    ctx.beginPath();
    ctx.moveTo(0, yStart);

    // Linha de crista sinuosa e suave
    const step = 40;
    for (let x = 0; x <= width + step; x += step) {
      const waveY = yStart + Math.sin(x * 0.006 + waveOffset) * 14 + Math.cos(x * 0.012 - waveOffset * 0.8) * 8;
      ctx.lineTo(x, waveY);
    }

    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();

    // Gradiente vertical que dissolve a crista para transparente sem nenhuma borda reta
    const bandGrad = ctx.createLinearGradient(0, yStart - 10, 0, yStart + bandHeight);
    bandGrad.addColorStop(0, 'rgba(74, 222, 128, 0)');
    bandGrad.addColorStop(0.35, layer.colorMid);
    bandGrad.addColorStop(1, layer.colorBase);

    ctx.fillStyle = bandGrad;
    ctx.globalAlpha = baseAlpha * 0.85;
    ctx.fill();
    ctx.restore();
  });

  // 3. Vinheta periférica suave para fechar a atmosfera
  ctx.save();
  const edgeVignette = ctx.createRadialGradient(
    width / 2, height / 2, width * 0.38,
    width / 2, height / 2, width * 0.72
  );
  edgeVignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
  edgeVignette.addColorStop(0.70, 'rgba(22, 101, 52, 0.08)');
  edgeVignette.addColorStop(1, 'rgba(2, 44, 18, 0.22)');
  ctx.fillStyle = edgeVignette;
  ctx.globalAlpha = baseAlpha;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  ctx.restore();
}

/**
 * Renderiza o Outdoor / Billboard "CryptoZombies" com sua sombra retangular realista no solo.
 * 
 * Regra Oficial do Usuário:
 * "sombra do outdor esta redondaa quando deveria refletir a forma do outdor retangular"
 */
export function drawBillboard(ctx, now) {
  if (!billboardImg && typeof window !== 'undefined') {
    initBillboard();
  }
  if (!billboardLoaded || !billboardImg) return;

  const cfg = (typeof window !== 'undefined' && window.billboardConfig) || billboardConfig;
  const bX = cfg.x ?? 512;
  const bY = cfg.y ?? 32;
  const bW = cfg.width ?? 216;
  const bH = cfg.height ?? 122;

  // 1. SOMBRA RETANGULAR PROJETADA NO GRAMADO (Reflete o formato retangular do painel)
  ctx.save();

  const sX = bX + (cfg.shadowOffsetX ?? 26);
  const sY = bY + (cfg.shadowOffsetY ?? 82);
  const sScaleX = cfg.shadowScaleX ?? 1.05;
  const sScaleY = cfg.shadowScaleY ?? 0.42;
  const sSkewX = cfg.shadowSkewX ?? -0.80;
  const sSkewY = cfg.shadowSkewY ?? -0.18;
  const sRotRad = ((cfg.shadowRotDeg ?? -12) * Math.PI) / 180;
  const sOpacity = cfg.shadowOpacity ?? 0.60;
  const sBlur = cfg.shadowBlur ?? 2;

  ctx.save();
  ctx.translate(sX, sY);
  ctx.rotate(sRotRad);
  ctx.transform(sScaleX, sSkewY, sSkewX, sScaleY, 0, 0);
  ctx.globalAlpha = sOpacity;

  if (billboardShadowCanvas) {
    // Projeta no chão a silhueta recortada exata da placa retangular e das pernas metálicas
    ctx.drawImage(billboardShadowCanvas, -bW * 0.08, -bH * 0.65, bW, bH);
  } else {
    // Projeção retangular procedural geométrica
    ctx.fillStyle = 'rgba(6, 20, 8, 0.90)';
    ctx.fillRect(0, -bH * 0.70, bW * 0.92, bH * 0.62);
    ctx.fillRect(bW * 0.22, -bH * 0.12, 12, bH * 0.22);
    ctx.fillRect(bW * 0.70, -bH * 0.12, 12, bH * 0.22);
  }
  ctx.restore();

  // 2. Sombras de contato profundo nos apoios metálicos de sustentação no gramado
  const leftFootX = bX + bW * 0.28;
  const leftFootY = bY + bH * 0.89;
  const rightFootX = bX + bW * 0.72;
  const rightFootY = bY + bH * 0.98;
  const footOpacity = cfg.footShadowOpacity ?? 0.85;

  ctx.fillStyle = `rgba(0, 10, 0, ${footOpacity})`;
  ctx.beginPath();
  ctx.ellipse(leftFootX, leftFootY, 13, 5.2, 0.12, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(rightFootX, rightFootY, 15, 6.2, 0.12, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // 3. Renderiza o outdoor vetorizado com proporções perfeitas e alta nitidez
  ctx.drawImage(billboardImg, bX, bY, bW, bH);
}

/**
 * Renderiza a Torre de Vigia e Alarme de Sirene no local exato demarcado pelo usuário.
 * 
 * Regras Oficiais do Usuário:
 * 1. "exatamente nesse local coloque essa torre , sem que ela fique sobre o muro"
 *    -> Posicionada no gramado oeste: tX = 138, tY = 218, tW = 84, tH = 120 (proporção 303x432).
 *    -> Não encosta nem sobrepõe a cerca de arame (que começa em X=226) nem o gerador de água à esquerda.
 * 2. "essa tore tocara uma sirene e a luz ficara girando em vermelho toda vez q o boss aparecer"
 *    -> Quando o Boss estiver ativo (isBossAlive), a cúpula do topo emite feixe giratório 360° em vermelho vibrante,
 *       com pulso de alerta no solo e efeito estroboscópico/lens flare.
 *    -> Em repouso (Boss inativo), a luz fica apagada/sutil.
 * 3. "adicione sombra tambem sem que pareça estar voando"
 *    -> Sombra direcional suave no solo projetada para sudeste (alinhada à iluminação solar da cidade).
 *    -> Sombras de oclusão profunda sob a base.
 *    -> 4 sombras de contato direto desenhadas sob cada um dos 4 apoios metálicos para fixação perfeita no solo.
 */
export function drawSirenTower(ctx, now, isBossAlive = false) {
  if (!sirenTowerImg && typeof window !== 'undefined') {
    initSirenTower();
  }
  if (!sirenTowerLoaded || !sirenTowerImg) return;

  // Imagem oficial recortada em alta definição (682x1024), escalada para o mapa 1444x1064
  const tW = 137;
  const tH = 206;
  const tX = 153;
  const tY = 233;

  // Coordenadas físicas exatas da base de cada uma das sapatas metálicas da torre (medidas no sprite oficial 682x1024)
  const footLeftX = tX + tW * (235 / 682);       // ~158.2
  const footLeftY = tY + tH * (894 / 1024);      // ~324.4
  const footCenterX = tX + tW * (337 / 682);     // ~174.4 (Perna do meio / frente)
  const footCenterY = tY + tH * (958 / 1024);    // ~334.6
  const footRightX = tX + tW * (458 / 682);      // ~193.5
  const footRightY = tY + tH * (895 / 1024);     // ~324.6
  const footBackX = tX + tW * (356 / 682);       // ~177.4 (Sapata traseira superior)
  const footBackY = tY + tH * (831 / 1024);      // ~314.5

  // 1. Sombras realistas da torre (corpo projetado no gramado + oclusão de contato nas 4 sapatas)
  ctx.save();
  
  const cfg = (typeof window !== 'undefined' && window.towerTiltConfig) || towerTiltConfig;
  const towerDrawable = sirenTowerShadedCanvas || sirenTowerImg;

  // REGRA OFICIAL DO USUÁRIO: A FRENTE DA TORRE É A PERNA DO MEIO (e deve deitar sentido a frente).
  // "veja que invez de pender para frente ele encolhe ou alonga , ela tinha que deitar sentido a frente"
  const topDeltaX = cfg.topDeltaX ?? (cfg.leanSides ? cfg.leanSides * tH : 0);
  const topDeltaY = cfg.topDeltaY ?? (cfg.leanSouth ? cfg.leanSouth * 45 : (cfg.leanFront ? cfg.leanFront * 45 : 32));
  const levelSidesVal = cfg.levelSides ?? cfg.skewY ?? 0;

  // Matriz de inclinação ancorada na perna do meio (0, 0):
  // O ponto do topo (0, -tH) deita exatamente para (topDeltaX, -tH + topDeltaY)
  const shearX = -topDeltaX / tH;
  const scaleYFactor = Math.max(0.2, (tH - topDeltaY) / tH) * (cfg.scaleY ?? 1.0);

  // Rotação horizontal tridimensional (Giro no eixo Y / Yaw)
  const yawRad = ((cfg.yawDeg || 0) * Math.PI) / 180;
  const horizScale = (cfg.scaleX ?? 0.90) * Math.cos(yawRad);

  // Nivelamento entre os lados esquerdo e direito (escada) com rotação Yaw
  const horizSkewY = levelSidesVal - Math.sin(yawRad) * 0.10;

  const rotRad = ((cfg.rotDeg ?? 0) * Math.PI) / 180;
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);

  // 1.0. SOMBRA DIRECIONAL DA ESTRUTURA DA TORRE NO SOLO (Controlada por cfg)
  if (sirenTowerShadowCanvas) {
    ctx.save();
    ctx.globalAlpha = cfg.shadowOpacity ?? 0.85;
    // Ponto de fixação na sapata central (perna do meio) + offsets
    ctx.translate(
      footCenterX + (cfg.offsetX || 0) + (cfg.shadowOffsetX || 0), 
      footCenterY + (cfg.offsetY || 0) + (cfg.shadowOffsetY || 0)
    );
    
    if (cfg.shadowRotDeg) {
      ctx.rotate((cfg.shadowRotDeg * Math.PI) / 180);
    }

    const shadowYawRad = ((cfg.shadowYawDeg || 0) * Math.PI) / 180;
    const sLength = cfg.shadowLength ?? 1.0;
    const sSkewX = (cfg.shadowSkewX ?? -0.75) * sLength;
    const sSkewY = (cfg.shadowSkewY ?? -0.26) * sLength;
    const sScaleX = (cfg.shadowScaleX ?? 1.0) * Math.cos(shadowYawRad);
    const sScaleY = (cfg.shadowScaleY ?? 1.0);

    ctx.transform(sScaleX, 0.0, sSkewX, sSkewY * sScaleY, 0, 0);
    ctx.drawImage(sirenTowerShadowCanvas, -tW * (337 / 682), -tH * (958 / 1024), tW, tH);
    ctx.restore();
  } else {
    // Fallback: projeção trapezoidal translúcida no solo para Sudeste
    ctx.save();
    ctx.fillStyle = 'rgba(6, 20, 8, 0.55)';
    ctx.beginPath();
    ctx.moveTo(footLeftX, footLeftY);
    ctx.lineTo(footRightX, footRightY);
    const topProjX = footCenterX + tH * 0.75;
    const topProjY = footCenterY + tH * 0.26;
    ctx.lineTo(topProjX + 16, topProjY + 5);
    ctx.lineTo(topProjX - 16, topProjY - 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const getTransformedFoot = (rawX, rawY) => {
    const dx = rawX - footCenterX;
    const dy = rawY - footCenterY;
    const tx = horizScale * dx + shearX * dy;
    const ty = horizSkewY * dx + scaleYFactor * dy;
    const rx = tx * cosR - ty * sinR;
    const ry = tx * sinR + ty * cosR;
    return {
      x: footCenterX + (cfg.offsetX || 0) + rx,
      y: footCenterY + (cfg.offsetY || 0) + ry
    };
  };

  const tFootBack = getTransformedFoot(footBackX, footBackY);
  const tFootLeft = getTransformedFoot(footLeftX, footLeftY);
  const tFootRight = getTransformedFoot(footRightX, footRightY);
  const tFootCenter = getTransformedFoot(footCenterX, footCenterY);

  // 1.1. Sombra poligonal firme conectando exatamente os 4 pés da torre no gramado (evita qualquer sensação de flutuação)
  ctx.save();
  ctx.fillStyle = 'rgba(4, 18, 6, 0.48)';
  ctx.beginPath();
  ctx.moveTo(tFootCenter.x, tFootCenter.y);
  ctx.lineTo(tFootRight.x, tFootRight.y);
  ctx.lineTo(tFootBack.x, tFootBack.y);
  ctx.lineTo(tFootLeft.x, tFootLeft.y);
  ctx.closePath();
  ctx.fill();

  // 1.2. Oclusão de contato profundo diretamente na base de cada pé (ancoragem física perfeita)
  ctx.fillStyle = 'rgba(0, 8, 0, 0.92)';
  [
    { foot: tFootBack, rx: 6.5, ry: 2.6 },
    { foot: tFootLeft, rx: 7.5, ry: 2.8 },
    { foot: tFootRight, rx: 8.0, ry: 3.0 },
    { foot: tFootCenter, rx: 9.0, ry: 3.2 }
  ].forEach(({ foot, rx, ry }) => {
    ctx.beginPath();
    ctx.ellipse(foot.x, foot.y + 0.5, rx * Math.max(0.4, Math.abs(horizScale)), ry, 0, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();

  ctx.restore();

  // 2. Desenho da Torre em Alta Resolução deitando no sentido da frente (perna do meio)
  // REGRA OFICIAL DO USUÁRIO: "ela tinha que deitar sentido a frente"
  ctx.save();
  ctx.translate(footCenterX + (cfg.offsetX || 0), footCenterY + (cfg.offsetY || 0));
  
  if (cfg.rotDeg) {
    ctx.rotate((cfg.rotDeg * Math.PI) / 180);
  }

  // Ancorado na perna do meio (sapata frontal): deita o topo para frente
  ctx.transform(horizScale, horizSkewY, shearX, scaleYFactor, 0, 0);
  ctx.drawImage(towerDrawable, -tW * (337 / 682), -tH * (958 / 1024), tW, tH);
  ctx.restore();

  // 2.1. Oclusão de contato na quina frontal da sapata central para perfeita ancoragem no solo
  ctx.save();
  ctx.fillStyle = 'rgba(0, 10, 0, 0.65)';
  ctx.beginPath();
  ctx.ellipse(tFootCenter.x, tFootCenter.y, 7.5 * Math.max(0.3, Math.abs(horizScale)), 1.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 3. Efeito da Sirene e Luz Giratória Vermelha no Topo da Torre
  // Posição exata do bulbo vermelho da sirene acompanhando o topo deitado da torre:
  const localBeaconX = tW * (338 / 682) - tW * (337 / 682);
  const localBeaconY = tH * (93 / 1024) - tH * (958 / 1024);
  
  const transBeaconX = horizScale * localBeaconX + shearX * localBeaconY;
  const transBeaconY = horizSkewY * localBeaconX + scaleYFactor * localBeaconY;
  
  const rotatedBeaconX = transBeaconX * cosR - transBeaconY * sinR;
  const rotatedBeaconY = transBeaconX * sinR + transBeaconY * cosR;

  const beaconX = footCenterX + (cfg.offsetX || 0) + rotatedBeaconX;
  const beaconY = footCenterY + (cfg.offsetY || 0) + rotatedBeaconY;

  // Exporta coordenadas em tempo real para controle direto por arrasto do mouse
  if (typeof window !== 'undefined') {
    window.sirenTowerCoordinates = {
      baseX: footCenterX + (cfg.offsetX || 0),
      baseY: footCenterY + (cfg.offsetY || 0),
      topX: beaconX,
      topY: beaconY,
      tW,
      tH,
      topDeltaX,
      topDeltaY
    };
  }

  // Desenha alça visual interativa quando o painel de calibrador estiver aberto ou arrastando
  if (typeof window !== 'undefined' && (window.isTowerCalibrating || window.isDraggingTowerTop)) {
    ctx.save();
    // Linha guia conectando a base da perna do meio ao topo da sirene
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(footCenterX + (cfg.offsetX || 0), footCenterY + (cfg.offsetY || 0));
    ctx.lineTo(beaconX, beaconY);
    ctx.stroke();

    // Alça de arraste no topo da sirene
    ctx.setLineDash([]);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.fillStyle = window.isDraggingTowerTop ? 'rgba(245, 158, 11, 0.6)' : 'rgba(245, 158, 11, 0.25)';
    ctx.beginPath();
    ctx.arc(beaconX, beaconY, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Ponto central
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(beaconX, beaconY, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Rótulo discreto
    ctx.font = 'bold 9px monospace';
    ctx.fillStyle = '#fde68a';
    ctx.textAlign = 'center';
    ctx.fillText('🖱️ Arraste p/ Sul', beaconX, beaconY - 20);
    ctx.restore();
  }

  if (isBossAlive) {
    ctx.save();
    const rotSpeed = 0.0055;
    const sirenAngle = (now * rotSpeed) % (Math.PI * 2);

    // REGRA OFICIAL DO USUÁRIO: "a luz deve girar em sentido horizontal tipo helice de helicoptero e nao parecendo um relogio"
    // e "dois feches de luz do mesmo tamanh dos dois lados"
    const beamLength = 170;
    const beamSpread = 0.34; // ~19 graus de abertura do feixe

    // Função para desenhar feixes de luz que giram no plano horizontal isométrico (como hélice de helicóptero):
    const drawHelicopterBeam = (angle, len, alpha) => {
      ctx.save();
      ctx.translate(beaconX, beaconY);
      // Plano horizontal 2.5D acompanhando suavemente o ângulo de nivelamento da cabine:
      ctx.transform(1.0, cfg.skewY * 0.6, 0.0, 0.28, 0, 0);

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, len, angle - beamSpread, angle + beamSpread);
      ctx.closePath();

      const beamGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, len);
      beamGrad.addColorStop(0, `rgba(255, 80, 80, ${alpha * 0.95})`);
      beamGrad.addColorStop(0.35, `rgba(239, 68, 68, ${alpha * 0.65})`);
      beamGrad.addColorStop(0.80, `rgba(220, 38, 38, ${alpha * 0.20})`);
      beamGrad.addColorStop(1, 'rgba(220, 38, 38, 0)');
      ctx.fillStyle = beamGrad;
      ctx.fill();

      // Feixe central laser luminoso dando corpo de hélice incandescente
      ctx.strokeStyle = `rgba(255, 220, 220, ${alpha * 0.70})`;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(angle) * len * 0.88, Math.sin(angle) * len * 0.88);
      ctx.stroke();

      ctx.restore();
    };

    // Feixes gêmeos 100% idênticos girando em sentido horizontal como hélice de helicóptero (opostos a 180° / Math.PI)
    drawHelicopterBeam(sirenAngle, beamLength, 0.85);
    drawHelicopterBeam(sirenAngle + Math.PI, beamLength, 0.85);

    // 3.3. Cúpula da Sirene com Brilho Incandescente
    const pulse = 1.0 + Math.sin(now * 0.015) * 0.15;
    const beaconGlow = ctx.createRadialGradient(beaconX, beaconY, 1, beaconX, beaconY, 16 * pulse);
    beaconGlow.addColorStop(0, '#ffffff');
    beaconGlow.addColorStop(0.30, '#ff4444');
    beaconGlow.addColorStop(0.70, 'rgba(239, 68, 68, 0.85)');
    beaconGlow.addColorStop(1, 'rgba(220, 38, 38, 0)');
    ctx.fillStyle = beaconGlow;
    ctx.beginPath();
    ctx.arc(beaconX, beaconY, 16 * pulse, 0, Math.PI * 2);
    ctx.fill();

    // 3.4. Lens Flare / Flash quando qualquer uma das pás/feixes passa apontando para frente (câmera)
    const bladeFacingCamera = Math.sin(sirenAngle);
    const facingIntensity = Math.max(0, Math.abs(bladeFacingCamera) - 0.72) / 0.28;
    if (facingIntensity > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${facingIntensity * 0.90})`;
      ctx.beginPath();
      ctx.arc(beaconX, beaconY, 6 * facingIntensity, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = `rgba(255, 200, 200, ${facingIntensity * 0.80})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(beaconX - 26 * facingIntensity, beaconY);
      ctx.lineTo(beaconX + 26 * facingIntensity, beaconY);
      ctx.moveTo(beaconX, beaconY - 10 * facingIntensity);
      ctx.lineTo(beaconX, beaconY + 10 * facingIntensity);
      ctx.stroke();
    }

    ctx.restore();
  } else {
    // 3.5. Sirene Desligada em Repouso
    ctx.save();
    ctx.fillStyle = 'rgba(120, 20, 20, 0.35)';
    ctx.beginPath();
    ctx.arc(beaconX, beaconY, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// ============================================================================
// SISTEMA DE CICLO DIA / NOITE PELO HORÁRIO REAL DE BRASÍLIA (UTC-3)
// ============================================================================
// - 06:00 às 06:45 (Brasília): Amanhecer suave (noite -> dourado -> dia pleno)
// - 06:45 às 18:00 (Brasília): Dia pleno
// - 18:00 às 18:45 (Brasília): Anoitecer suave (dia -> pôr do sol dourado -> noite)
// - 18:45 às 06:00 (Brasília): Noite enluarada com luzes quentes acesas na base
const BRASILIA_OFFSET_MS = -3 * 60 * 60 * 1000; // UTC-3 fixo (Horário Oficial de Brasília)
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function getDayNightState(nowMs, mode = 'auto') {
  if (mode === 'day') return { nightFactor: 0, duskFactor: 0, phase: 'day' };
  if (mode === 'night') return { nightFactor: 1, duskFactor: 0, phase: 'night' };

  const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
  const brMsInDay = (((ts + BRASILIA_OFFSET_MS) % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;
  const hour = brMsInDay / 3600000; // 0.000 a 24.000 em Horário de Brasília

  let nightFactor = 0;
  let duskFactor = 0;
  let phase = 'day';

  if (hour >= 6.0 && hour < 6.75) {
    // 06:00 -> 06:45: começa a amanhecer às 06h00
    const p = (hour - 6.0) / 0.75; // 0 -> 1
    nightFactor = 1 - (p * p * (3 - 2 * p));
    duskFactor = Math.sin(p * Math.PI);
    phase = p < 0.5 ? 'night' : 'dawn';
  } else if (hour >= 6.75 && hour < 18.0) {
    // 06:45 -> 18:00: dia pleno
    nightFactor = 0;
    duskFactor = 0;
    phase = 'day';
  } else if (hour >= 18.0 && hour < 18.75) {
    // 18:00 -> 18:45: começa a anoitecer às 18h00
    const p = (hour - 18.0) / 0.75; // 0 -> 1
    nightFactor = p * p * (3 - 2 * p);
    duskFactor = Math.sin(p * Math.PI);
    phase = p < 0.5 ? 'dusk' : 'night';
  } else {
    // 18:45 -> 06:00: noite plena
    nightFactor = 1;
    duskFactor = 0;
    phase = 'night';
  }

  return { nightFactor, duskFactor, phase };
}

export function drawDayNightOverlay(ctx, width, height, now, mode = 'auto') {
  const { nightFactor, duskFactor } = getDayNightState(Date.now(), mode);
  if (nightFactor <= 0.005 && duskFactor <= 0.005) return;

  // Pré-renderiza máscara noturna + pontos de luz quente da base 1 única vez (zero gradiente a 60fps!)
  if (
    typeof document !== 'undefined' &&
    (!drawDayNightOverlay._nightMask ||
      drawDayNightOverlay._w !== width ||
      drawDayNightOverlay._h !== height)
  ) {
    const sx = width / 1444;
    const sy = height / 1064;

    // Pontos de luz reais no mapa (apenas base militar/hospital/armaria/portão e outdoor)
    const lightPools = [
      { x: 540 * sx, y: 415 * sy, r: 215 * sx, warm: 0.24 }, // Enfermaria esquerda
      { x: 685 * sx, y: 345 * sy, r: 215 * sx, warm: 0.24 }, // Enfermaria topo
      { x: 675 * sx, y: 535 * sy, r: 195 * sx, warm: 0.22 }, // Balcão médico e leitos inferiores
      { x: 935 * sx, y: 465 * sy, r: 215 * sx, warm: 0.26 }, // Parede de armas / John Armeiro
      { x: 855 * sx, y: 555 * sy, r: 175 * sx, warm: 0.20 }, // Pátio interno
      { x: 935 * sx, y: 650 * sy, r: 120 * sx, warm: 0.18 }, // Portão da base
      { x: 760 * sx, y: 80 * sy, r: 160 * sx, warm: 0.20 }   // Outdoor CryptoZombies iluminado
    ];

    // 1. Camada de escuridão azul enluarada com recortes suaves de luz
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = width;
    maskCanvas.height = height;
    const mCtx = maskCanvas.getContext('2d');
    if (mCtx) {
      mCtx.fillStyle = 'rgba(6, 14, 38, 0.62)';
      mCtx.fillRect(0, 0, width, height);

      mCtx.globalCompositeOperation = 'destination-out';
      for (const lp of lightPools) {
        const g = mCtx.createRadialGradient(lp.x, lp.y, lp.r * 0.1, lp.x, lp.y, lp.r);
        g.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
        g.addColorStop(0.55, 'rgba(0, 0, 0, 0.35)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        mCtx.fillStyle = g;
        mCtx.beginPath();
        mCtx.arc(lp.x, lp.y, lp.r, 0, Math.PI * 2);
        mCtx.fill();
      }
      mCtx.globalCompositeOperation = 'source-over';
    }

    // 2. Camada de brilho quente âmbar das lanternas e luminárias acesas à noite
    const warmCanvas = document.createElement('canvas');
    warmCanvas.width = width;
    warmCanvas.height = height;
    const wCtx = warmCanvas.getContext('2d');
    if (wCtx) {
      for (const lp of lightPools) {
        const g = wCtx.createRadialGradient(lp.x, lp.y, 4, lp.x, lp.y, lp.r * 0.85);
        g.addColorStop(0, `rgba(255, 198, 105, ${lp.warm})`);
        g.addColorStop(0.5, `rgba(245, 158, 11, ${lp.warm * 0.42})`);
        g.addColorStop(1, 'rgba(245, 158, 11, 0)');
        wCtx.fillStyle = g;
        wCtx.beginPath();
        wCtx.arc(lp.x, lp.y, lp.r * 0.85, 0, Math.PI * 2);
        wCtx.fill();
      }
    }

    drawDayNightOverlay._nightMask = maskCanvas;
    drawDayNightOverlay._nightWarm = warmCanvas;
    drawDayNightOverlay._w = width;
    drawDayNightOverlay._h = height;
  }

  ctx.save();
  // Tonalidade dourada suave durante o pôr do sol / amanhecer
  if (duskFactor > 0.005) {
    ctx.fillStyle = `rgba(217, 98, 28, ${(duskFactor * 0.17).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  // Máscara noturna + iluminação quente da base (2 blits 1:1 super rápidos)
  if (nightFactor > 0.005 && drawDayNightOverlay._nightMask) {
    ctx.globalAlpha = nightFactor;
    ctx.drawImage(drawDayNightOverlay._nightMask, 0, 0);
    if (drawDayNightOverlay._nightWarm) {
      ctx.drawImage(drawDayNightOverlay._nightWarm, 0, 0);
    }
  }
  ctx.restore();
}
