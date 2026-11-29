// CRYPTOZOMBIES — MOTOR MATEMÁTICO DO SIMULADOR DE ROI
// Modela a produção efetiva considerando limite de 15 vagas, ciclos de trabalho, descanso na casa e revezamento automático.

export function calculateRoiScenario({
  chestCategory = 'miner',
  chestQuantity = 1,
  houseId = 'basic',
  scenario = 'expected', // 'conservative' | 'expected' | 'optimistic'
  config
}) {
  const chest = config.chests[chestCategory] || config.chests.miner;
  const house = config.houses[houseId] || config.houses.none;
  const probs = chest.probabilities;
  const rate = config.minerCoinUsdtRate || 1.0;

  // 1. Custos de Investimento
  const chestCost = chest.costUsdt * chestQuantity;
  const houseCost = house.costUsdt;
  const totalInvestment = chestCost + houseCost;
  const totalHeroes = chest.heroesCount * chestQuantity;

  // 2. Distribuição das Raridades por Cenário
  let rarities = { common: 0, rare: 0, super_rare: 0, epic: 0, legendary: 0, super_legend: 0 };

  if (scenario === 'conservative') {
    // Cenário Conservador: Mais comuns, menos épicos/lendários que a média
    const cPct = Math.min(100, (probs.common || 0) + 15);
    const rPct = Math.max(0, (probs.rare || 0) - 5);
    const srPct = Math.max(0, (probs.super_rare || 0) - 3);
    const ePct = Math.max(0, (probs.epic || 0) - 5);
    const lPct = Math.max(0, (probs.legendary || 0) - 2);
    const slPct = Math.max(0, 100 - cPct - rPct - srPct - ePct - lPct);

    rarities.common = Math.round(totalHeroes * (cPct / 100));
    rarities.rare = Math.round(totalHeroes * (rPct / 100));
    rarities.super_rare = Math.round(totalHeroes * (srPct / 100));
    rarities.epic = Math.round(totalHeroes * (ePct / 100));
    rarities.legendary = Math.round(totalHeroes * (lPct / 100));
    rarities.super_legend = Math.max(0, totalHeroes - rarities.common - rarities.rare - rarities.super_rare - rarities.epic - rarities.legendary);
  } else if (scenario === 'optimistic') {
    // Cenário Otimista: Menos comuns, mais raros/épicos/lendários que a média
    const slPct = Math.min(100, (probs.super_legend || 0) + 3);
    const lPct = Math.min(100, (probs.legendary || 0) + 6);
    const ePct = Math.min(100, (probs.epic || 0) + 10);
    const srPct = Math.min(100, (probs.super_rare || 0) + 4);
    const rPct = Math.min(100, (probs.rare || 0) + 5);
    const cPct = Math.max(0, 100 - slPct - lPct - ePct - srPct - rPct);

    rarities.super_legend = Math.round(totalHeroes * (slPct / 100));
    rarities.legendary = Math.round(totalHeroes * (lPct / 100));
    rarities.epic = Math.round(totalHeroes * (ePct / 100));
    rarities.super_rare = Math.round(totalHeroes * (srPct / 100));
    rarities.rare = Math.round(totalHeroes * (rPct / 100));
    rarities.common = Math.max(0, totalHeroes - rarities.super_legend - rarities.legendary - rarities.epic - rarities.super_rare - rarities.rare);
  } else {
    // Cenário Esperado (Média Ponderada Exata das Probabilidades)
    rarities.common = parseFloat((totalHeroes * ((probs.common || 0) / 100)).toFixed(2));
    rarities.rare = parseFloat((totalHeroes * ((probs.rare || 0) / 100)).toFixed(2));
    rarities.super_rare = parseFloat((totalHeroes * ((probs.super_rare || 0) / 100)).toFixed(2));
    rarities.epic = parseFloat((totalHeroes * ((probs.epic || 0) / 100)).toFixed(2));
    rarities.legendary = parseFloat((totalHeroes * ((probs.legendary || 0) / 100)).toFixed(2));
    rarities.super_legend = parseFloat((totalHeroes * ((probs.super_legend || 0) / 100)).toFixed(2));
  }

  // 3. Produção Base e Tempo de Trabalho / Descanso por Raridade
  let totalTeamBasePerHour = 0;
  let weightedMaxEnergy = 0;
  let weightedDrainPerMin = 0;
  let weightedRecoveryMins = 0;

  const tiers = ['common', 'rare', 'super_rare', 'epic', 'legendary', 'super_legend'];
  tiers.forEach(tier => {
    const count = rarities[tier] || 0;
    const attr = config.rarityAttributes[tier];

    let prod = 0;
    let power = 0;
    if (scenario === 'conservative') {
      prod = attr.coinsPerHourMin;
      power = attr.basePowerMin;
    } else if (scenario === 'optimistic') {
      prod = attr.coinsPerHourMax;
      power = attr.basePowerMax;
    } else {
      prod = (attr.coinsPerHourMin + attr.coinsPerHourMax) / 2;
      power = (attr.basePowerMin + attr.basePowerMax) / 2;
    }

    totalTeamBasePerHour += count * prod;
    weightedMaxEnergy += count * attr.maxEnergy;
    weightedDrainPerMin += count * attr.energyDrainPerMinute;
    weightedRecoveryMins += count * attr.baseRecoveryMinutes;
  });

  const avgMaxEnergy = totalHeroes > 0 ? weightedMaxEnergy / totalHeroes : 100;
  const avgDrainPerMin = totalHeroes > 0 ? weightedDrainPerMin / totalHeroes : 1.0;
  const avgBaseRecMins = totalHeroes > 0 ? weightedRecoveryMins / totalHeroes : 240;

  // Tempo médio de trabalho até esgotar energia (minutos e horas)
  const avgWorkMinutes = avgMaxEnergy / avgDrainPerMin; // ex: 100 a 250 min
  const avgWorkHours = avgWorkMinutes / 60;

  // Tempo médio de recuperação na casa selecionada
  const recoveryMultiplier = house.recoverySpeedMultiplier || 0.5;
  const avgRestMinutes = avgBaseRecMins / recoveryMultiplier; // ex: 240 / 1.5 = 160 min
  const avgRestHours = avgRestMinutes / 60;

  // 4. Dinâmica da Mina: Limite de 15 Vagas e Revezamento Automático
  const maxActive = Math.min(15, Math.round(totalHeroes));
  const reserves = Math.max(0, Math.round(totalHeroes) - maxActive);
  const houseSlots = house.slots || 0;

  // Fator de Ocupação da Mina (Uptime Efetivo das 15 vagas)
  let effectiveUptime = 0;

  if (totalHeroes <= 15) {
    // Sem reservas suficientes para revezamento contínuo:
    // A equipe trabalha -> esgota energia -> vai para a casa -> descansa -> volta.
    // Uptime das vagas = Tempo Trabalho / (Tempo Trabalho + Tempo Descanso)
    // Se a casa tiver menos camas que heróis, os que ficam esperando no chão demoram mais
    const bedsAvailable = Math.min(houseSlots, totalHeroes);
    const sleepingOnGround = Math.max(0, totalHeroes - bedsAvailable);
    const effectiveRestHours = (bedsAvailable * avgRestHours + sleepingOnGround * (avgBaseRecMins / (0.5 * 60))) / totalHeroes;

    effectiveUptime = avgWorkHours / (avgWorkHours + effectiveRestHours);
  } else {
    // Com reservas para revezamento automático:
    // Enquanto 15 mineram, os outros descansam na casa.
    // Proporção de revezamento:
    const activeHeroes = 15;
    const restingHeroes = totalHeroes - 15;
    const restingWithBed = Math.min(houseSlots, restingHeroes);
    const restingWaiting = Math.max(0, restingHeroes - restingWithBed);

    // Razão entre reposição de energia vs consumo
    const teamRecoveryRatio = (restingWithBed * (1 / avgRestHours) + restingWaiting * (1 / (avgBaseRecMins / 30))) / (activeHeroes * (1 / avgWorkHours));
    
    // Uptime das 15 vagas aumenta com mais heróis reservas e casas melhores
    effectiveUptime = Math.min(0.98, 0.45 + teamRecoveryRatio * 0.45);
  }

  // 5. Produção Efetiva Real
  // Considera apenas a capacidade das 15 vagas ativas multiplicada pelo uptime real
  const activeHeroesRatio = Math.min(1.0, 15 / Math.max(1, totalHeroes));
  const activeBasePerHour = totalTeamBasePerHour * activeHeroesRatio;
  
  const effectiveCoinsPerHour = activeBasePerHour * effectiveUptime;
  // Regra Oficial 9.0: A projeção de ROI deve considerar 12 horas diárias como cenário médio de referência (não 24 horas obrigatórias)
  const referenceHoursPerDay = 12;
  const effectiveCoinsPerDay = effectiveCoinsPerHour * referenceHoursPerDay;
  const effectiveCoinsPerMonth = effectiveCoinsPerDay * 30;

  const dailyUsd = effectiveCoinsPerDay * rate;
  const monthlyUsd = effectiveCoinsPerMonth * rate;

  // 6. Métricas Financeiras Oficiais da Especificação
  // ROI diário = (Produção diária inicial / Investimento total) × 100
  const roiDailyPct = totalInvestment > 0 ? (dailyUsd / totalInvestment) * 100 : 0;

  // Curva de Envelhecimento Real:
  // Base: 18 anos. Aos 90 dias reais chega a 60 anos (1ª redução: -15%).
  // Aos 70 anos (~111 dias): -30%. Aos 80 anos (~133 dias): -50% (evolução).
  const calcAgingAdjustedReturn = (days) => {
    let acc = 0;
    for (let d = 1; d <= days; d++) {
      const age = Math.min(80, Math.floor(18 + d * (42 / 90)));
      const red = age >= 80 ? 0.50 : age >= 70 ? 0.30 : age >= 60 ? 0.15 : 0;
      acc += dailyUsd * (1 - red);
    }
    return acc;
  };

  // Payback Real considerando o desgaste progressivo por idade
  let accumulated = 0;
  let paybackDays = 999;
  if (totalInvestment <= 0) {
    paybackDays = 0;
  } else if (dailyUsd > 0) {
    for (let d = 1; d <= 3650; d++) {
      const age = Math.min(80, Math.floor(18 + d * (42 / 90)));
      const red = age >= 80 ? 0.50 : age >= 70 ? 0.30 : age >= 60 ? 0.15 : 0;
      accumulated += dailyUsd * (1 - red);
      if (accumulated >= totalInvestment) {
        paybackDays = d;
        break;
      }
    }
  }

  // Retornos Acumulados Projetados com Envelhecimento Real
  const projectedReturn15d = calcAgingAdjustedReturn(15);
  const projectedReturn30d = calcAgingAdjustedReturn(30);
  const projectedReturn60d = calcAgingAdjustedReturn(60);
  const projectedReturn90d = calcAgingAdjustedReturn(90);
  const projectedReturn180d = calcAgingAdjustedReturn(180);

  return {
    scenario,
    chestCategory,
    chestQuantity,
    houseId,
    chestCost,
    houseCost,
    totalInvestment,
    totalHeroes: Math.round(totalHeroes),
    rarities,
    maxActive,
    reserves,
    houseSlots,
    recoveryMultiplier,
    avgWorkHours: parseFloat(avgWorkHours.toFixed(1)),
    avgRestHours: parseFloat(avgRestHours.toFixed(1)),
    effectiveUptimePct: Math.round(effectiveUptime * 100),
    effectiveCoinsPerHour: parseFloat(effectiveCoinsPerHour.toFixed(3)),
    effectiveCoinsPerDay: parseFloat(effectiveCoinsPerDay.toFixed(2)),
    effectiveCoinsPerMonth: parseFloat(effectiveCoinsPerMonth.toFixed(1)),
    dailyUsd: parseFloat(dailyUsd.toFixed(2)),
    monthlyUsd: parseFloat(monthlyUsd.toFixed(2)),
    roiDailyPct: parseFloat(roiDailyPct.toFixed(2)),
    paybackDays: Math.round(paybackDays),
    projectedReturn15d: parseFloat(projectedReturn15d.toFixed(2)),
    projectedReturn30d: parseFloat(projectedReturn30d.toFixed(2)),
    projectedReturn60d: parseFloat(projectedReturn60d.toFixed(2)),
    projectedReturn90d: parseFloat(projectedReturn90d.toFixed(2)),
    projectedReturn180d: parseFloat(projectedReturn180d.toFixed(2))
  };
}
