// HP base único dos heróis por raridade (sem distinção de classe Resistente/Ágil).
// O HP máximo é aplicado ao herói e o dano atual é convertido preservando sua porcentagem.
const HERO_BASE_HP = {
  common: 1000,
  rare: 1200,
  super_rare: 1400,
  epic: 1600,
  legendary: 1800,
  super_legend: 2000
};

export function getHeroBaseHP(rarity) {
  const key = String(rarity || 'common').toLowerCase().replace(/[\s-]/g, '_');
  const aliases = {
    superrare: 'super_rare',
    super_raro: 'super_rare',
    superlegend: 'super_legend',
    super_lendario: 'super_legend',
    super_legendary: 'super_legend'
  };
  return HERO_BASE_HP[aliases[key] || key] || HERO_BASE_HP.common;
}

export function applyHeroBaseHP(hero) {
  const maxHealth = getHeroBaseHP(hero?.rarity);
  const previousMax = Number(hero?.maxHealth) > 0 ? Number(hero.maxHealth) : (typeof hero?.currentHealth === 'number' ? 100 : maxHealth);
  const hasCurrent = typeof hero?.currentHealth === 'number' && Number.isFinite(hero.currentHealth);
  const currentHealth = hasCurrent
    ? Math.max(0, Math.min(maxHealth, (hero.currentHealth / previousMax) * maxHealth))
    : maxHealth;
  if (hero?.maxHealth === maxHealth && hero?.currentHealth === currentHealth) return hero;
  return { ...hero, maxHealth, currentHealth };
}

/**
 * Regra Oficial Offline: enquanto o jogador estiver offline (fora do jogo),
 * TODOS os heróis com vida abaixo de 100% recuperam energia simultaneamente
 * na mesma taxa da enfermaria (142,5 PV/h × velocidade da Base), mesmo que
 * não estivessem internados na enfermaria ('work', 'reserve', 'waiting_house', 'injured' ou 'house').
 */
export function applyOfflineHeroRecovery(
  miners,
  elapsedSeconds,
  { recoverySpeedPct = 100 } = {}
) {
  if (!Array.isArray(miners) || miners.length === 0) return miners;
  const elapsed = Number(elapsedSeconds);
  if (!Number.isFinite(elapsed) || elapsed <= 1) return miners;

  const healRatePerSec = (142.5 / 3600) * ((Number(recoverySpeedPct) || 100) / 100);
  if (healRatePerSec <= 0) return miners;

  const effectiveElapsed = Math.min(elapsed, 7 * 24 * 3600);
  const healAmount = healRatePerSec * effectiveElapsed;
  let changed = false;

  const list = miners.map((m) => {
    const maxHp = Number(m.maxHealth) > 0 ? Number(m.maxHealth) : getHeroBaseHP(m.rarity);
    const curHp = typeof m.currentHealth === 'number' && Number.isFinite(m.currentHealth)
      ? m.currentHealth
      : maxHp * 0.05;

    if (curHp >= maxHp - 0.001) {
      if (m.status === 'house' || m.status === 'waiting_house' || m.status === 'injured' || m.injuredAwaitingRescue) {
        changed = true;
        return {
          ...m,
          currentHealth: maxHp,
          status: 'reserve',
          injuredAwaitingRescue: false,
          injuryQueueSequence: null
        };
      }
      return m;
    }

    const nextHp = Math.min(maxHp, curHp + healAmount);
    changed = true;

    if (nextHp >= maxHp - 0.001) {
      return {
        ...m,
        currentHealth: maxHp,
        status: m.status === 'work' ? 'work' : 'reserve',
        injuredAwaitingRescue: false,
        injuryQueueSequence: null
      };
    }

    return {
      ...m,
      currentHealth: nextHp
    };
  });

  return changed ? list : miners;
}
