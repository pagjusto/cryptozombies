import React, { useState, useEffect } from 'react';
import { X, Save, RotateCcw, AlertTriangle, CheckCircle2, Sliders, Shield, DollarSign, Home, Layers, Sparkles, Zap, Tv, Users, RefreshCw, Search, Droplets } from 'lucide-react';
import { getCryptoZombiesConfig, saveCryptoZombiesConfig, resetCryptoZombiesConfig, DEFAULT_CRYPTO_ZOMBIES_CONFIG } from '../data/cryptoZombiesConfig';
import AdminAdsMonetizationTab from './AdminAdsMonetizationTab';
import AdminConstructionChestsTab from './AdminConstructionChestsTab';
import AdminIndividualMapsTab from './AdminIndividualMapsTab';
import { fetchPendingWithdrawals, settleWithdrawalOnServer, fetchAdminUsersOverview, fetchAdminLiquidityPool, fetchTreasuryOnChainBalance } from '../services/supabaseService';

export default function AdminConfigModal({
  isOpen,
  onClose,
  onConfigUpdated,
  miners = [],
  onOpenSpawnZones,
  onToggleCollisionEditor,
  isCollisionEditorOpen = false,
  onOpenTowerModal,
  onOpenBillboardModal,
  onToggleBossTest,
  isBossActiveNow = false
}) {
  const [config, setConfig] = useState(() => getCryptoZombiesConfig());
  const [activeTab, setActiveTab] = useState('chests'); // 'chests' | 'houses' | 'rarities' | 'general'
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [validationErrors, setValidationErrors] = useState({});
  const [pendingWithdrawals, setPendingWithdrawals] = useState([]);
  const [loadingWithdrawals, setLoadingWithdrawals] = useState(false);
  const [payoutHashMap, setPayoutHashMap] = useState({});
  const [withdrawalFeedback, setWithdrawalFeedback] = useState('');
  const [adminUsers, setAdminUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [usersSearch, setUsersSearch] = useState('');
  const [liquidityPool, setLiquidityPool] = useState(null);
  const [treasuryOnChain, setTreasuryOnChain] = useState(null);
  const [loadingLiquidity, setLoadingLiquidity] = useState(false);

  const loadWithdrawals = async () => {
    setLoadingWithdrawals(true);
    const list = await fetchPendingWithdrawals();
    setPendingWithdrawals(list || []);
    setLoadingWithdrawals(false);
  };

  const loadAdminUsers = async () => {
    setLoadingUsers(true);
    setUsersError('');
    const res = await fetchAdminUsersOverview();
    if (!res?.ok) {
      setUsersError(res?.error || 'Não foi possível carregar os usuários.');
      setAdminUsers([]);
    } else {
      setAdminUsers(res.users || []);
    }
    setLoadingUsers(false);
  };

  const loadLiquidityPool = async () => {
    setLoadingLiquidity(true);
    const [poolRes, chainRes] = await Promise.all([
      fetchAdminLiquidityPool(),
      fetchTreasuryOnChainBalance(),
    ]);
    setLiquidityPool(poolRes);
    setTreasuryOnChain(chainRes);
    setLoadingLiquidity(false);
  };

  useEffect(() => {
    if (isOpen && activeTab === 'withdrawals') {
      loadWithdrawals();
    } else if (isOpen && activeTab === 'users') {
      loadAdminUsers();
    } else if (isOpen && activeTab === 'liquidity') {
      loadLiquidityPool();
    }
  }, [isOpen, activeTab]);

  useEffect(() => {
    if (isOpen) {
      setConfig(getCryptoZombiesConfig());
      setSaveSuccess(false);
      setValidationErrors({});
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const sumChestProbabilities = (p = {}) => {
    const raw =
      (Number(p.common) || 0) +
      (Number(p.rare) || 0) +
      (Number(p.super_rare) || 0) +
      (Number(p.epic) || 0) +
      (Number(p.legendary) || 0) +
      (Number(p.super_legend) || 0);
    return Math.round(raw * 100) / 100;
  };

  // Validador de Probabilidades (Soma de cada baú deve ser obrigatoriamente 100%)
  const validateProbabilities = (newConfig) => {
    const errors = {};
    const chests = newConfig.chests || {};
    Object.keys(chests).forEach(k => {
      const p = chests[k].normalProbabilities || chests[k].probabilities;
      if (p) {
        const sum = sumChestProbabilities(p);
        if (Math.abs(sum - 100) >= 0.05) {
          errors[k] = `A soma das probabilidades do ${chests[k].name} deve ser exatamente 100% (atual: ${sum}%).`;
        }
      }
      if (chests[k].adBonusProbabilities) {
        const bp = chests[k].adBonusProbabilities;
        const bsum = sumChestProbabilities(bp);
        if (Math.abs(bsum - 100) >= 0.05) {
          errors[`${k}_bonus`] = `A soma das probabilidades COM ANÚNCIO do ${chests[k].name} deve ser exatamente 100% (atual: ${bsum}%).`;
        }
      }
    });
    return errors;
  };

  const handleProbabilityChange = (chestId, rarityKey, value, poolKey = 'probabilities') => {
    const parsed = parseFloat(String(value).replace(',', '.'));
    const num = Math.max(0, Math.min(100, Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0));
    setConfig(prev => {
      const targetChest = prev.chests[chestId];
      if (poolKey === 'adBonusProbabilities') {
        const nextAdBonus = {
          ...(targetChest.adBonusProbabilities || {}),
          [rarityKey]: num
        };
        const nextConfig = {
          ...prev,
          chests: {
            ...prev.chests,
            [chestId]: {
              ...targetChest,
              adBonusProbabilities: nextAdBonus
            }
          }
        };
        setValidationErrors(validateProbabilities(nextConfig));
        return nextConfig;
      }
      const nextProbs = {
        ...targetChest.probabilities,
        [rarityKey]: num
      };
      const nextChest = {
        ...targetChest,
        probabilities: nextProbs,
        ...(targetChest.normalProbabilities ? { normalProbabilities: { ...targetChest.normalProbabilities, [rarityKey]: num } } : {})
      };
      const nextConfig = {
        ...prev,
        chests: {
          ...prev.chests,
          [chestId]: nextChest
        }
      };
      setValidationErrors(validateProbabilities(nextConfig));
      return nextConfig;
    });
  };

  const handleChestPriceChange = (chestId, value) => {
    const parsed = parseFloat(String(value).replace(',', '.'));
    const num = Math.max(0.01, Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 1);
    setConfig(prev => ({
      ...prev,
      chests: {
        ...prev.chests,
        [chestId]: {
          ...prev.chests[chestId],
          costUsdt: num
        }
      }
    }));
  };

  const handleHouseChange = (houseId, field, value) => {
    const num = parseFloat(value) || 0;
    setConfig(prev => ({
      ...prev,
      houses: {
        ...prev.houses,
        [houseId]: {
          ...prev.houses[houseId],
          [field]: num
        }
      }
    }));
  };

  const handleRarityAttrChange = (rarityId, field, value) => {
    const num = parseFloat(value) || 0;
    setConfig(prev => ({
      ...prev,
      rarityAttributes: {
        ...prev.rarityAttributes,
        [rarityId]: {
          ...prev.rarityAttributes[rarityId],
          [field]: num
        }
      }
    }));
  };

  const handleSave = () => {
    const errors = validateProbabilities(config);
    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      return;
    }

    saveCryptoZombiesConfig(config);
    setSaveSuccess(true);
    if (onConfigUpdated) onConfigUpdated(config);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const handleReset = () => {
    if (window.confirm('Deseja restaurar todos os parâmetros para os valores originais da especificação?')) {
      const def = resetCryptoZombiesConfig();
      setConfig(def);
      setValidationErrors({});
      if (onConfigUpdated) onConfigUpdated(def);
    }
  };

  const hasErrors = Object.keys(validationErrors).length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-fadeIn select-none font-tech">
      <div 
        className="relative w-full max-w-3xl max-h-[92vh] rounded-3xl p-5 sm:p-6 bg-slate-900 border-2 border-slate-700 text-slate-100 shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* CABEÇALHO ADMIN */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-slate-800 border border-white/60 flex items-center justify-center overflow-hidden p-1 shadow-md">
              <img src="/assets/icons/settings_gear.webp" alt="Configurações" className="w-full h-full object-contain icon-white-border" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-arcade text-sm sm:text-base text-amber-400">
                  PAINEL ADMINISTRATIVO & BALANCEAMENTO
                </h2>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">
                  CRYPTOZOMBIES
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Configure preços dos baús, probabilidades, casas e atributos refletidos no jogo e no simulador.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* NAVEGAÇÃO DE ABAS ADMIN */}
        <div className="flex gap-2 py-3 border-b border-slate-800/80 shrink-0 overflow-x-auto no-scrollbar">
          <button
            onClick={() => setActiveTab('chests')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'chests'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Layers size={14} />
            <span>1. Baús & Probabilidades</span>
          </button>
          <button
            onClick={() => setActiveTab('houses')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'houses'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Home size={14} />
            <span>2. Casas & Descanso</span>
          </button>
          <button
            onClick={() => setActiveTab('rarities')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'rarities'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Sparkles size={14} />
            <span>3. Atributos das Raridades</span>
          </button>
          <button
            onClick={() => setActiveTab('general')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'general'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Sliders size={14} />
            <span>4. Geral & Cotação</span>
          </button>
          <button
            onClick={() => setActiveTab('upgrades')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'upgrades'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Zap size={14} />
            <span>5. Upgrades & Simulador</span>
          </button>
          <button
            onClick={() => setActiveTab('monetization')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'monetization'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Tv size={14} />
            <span>6. Monetização & Anúncios</span>
          </button>
          <button
            onClick={() => setActiveTab('construction')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'construction'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <span>🧱</span>
            <span>7. Baús de Construção</span>
          </button>
          <button
            onClick={() => setActiveTab('maps')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'maps'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <span>🗺️</span>
            <span>8. Mapas & Jazidas</span>
          </button>
          <button
            onClick={() => setActiveTab('tools')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'tools'
                ? 'bg-amber-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <span>🛠️</span>
            <span>9. Calibração & Mapa</span>
          </button>
          <button
            onClick={() => setActiveTab('withdrawals')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'withdrawals'
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <span>💸</span>
            <span>10. Saques Pendentes</span>
          </button>
          <button
            onClick={() => setActiveTab('users')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'users'
                ? 'bg-sky-500 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Users size={14} />
            <span>11. Usuários & Mineração</span>
          </button>
          <button
            onClick={() => setActiveTab('liquidity')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
              activeTab === 'liquidity'
                ? 'bg-cyan-400 text-slate-950 shadow-sm'
                : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <Droplets size={14} />
            <span>12. Pool de Liquidez</span>
          </button>
        </div>

        {/* CORPO DE EDIÇÃO */}
        <div className="flex-1 overflow-y-auto no-scrollbar py-4 space-y-4">

          {/* ABA 1: BAÚS E PROBABILIDADES */}
          {activeTab === 'chests' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Configure preços e probabilidades de cada um dos 4 baús (cada linha deve somar 100%):</span>
              </div>

              {Object.values(config.chests).map(c => {
                const error = validationErrors[c.id];
                const probs = c.normalProbabilities || c.probabilities || {};
                const sum = sumChestProbabilities(probs);
                const isSumValid = Math.abs(sum - 100) < 0.05;

                return (
                  <div key={c.id} className="bg-slate-950/80 p-4 rounded-2xl border border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-2xl">{c.icon}</span>
                        <div>
                          <h4 className="font-bold text-sm text-white">{c.name} ({c.heroesCount} {c.heroesCount === 1 ? 'herói' : 'heróis'})</h4>
                          <span className="text-[11px] text-slate-400">{c.description}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-400">Preço (USDT):</span>
                        <input
                          type="number"
                          step="0.01"
                          value={c.costUsdt}
                          onChange={e => handleChestPriceChange(c.id, e.target.value)}
                          className="w-24 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 font-mono font-bold text-amber-300 text-center text-xs focus:outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>

                    {/* Inputs de Probabilidades (6 Raridades) */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2 border-t border-slate-900">
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-1">Comum (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={probs.common ?? 0}
                          onChange={e => handleProbabilityChange(c.id, 'common', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-center font-mono text-xs text-slate-300"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-blue-400 block mb-1">Raro (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={probs.rare ?? 0}
                          onChange={e => handleProbabilityChange(c.id, 'rare', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-blue-500/30 text-center font-mono text-xs text-blue-300"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-sky-400 block mb-1">Super Raro (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={probs.super_rare ?? 0}
                          onChange={e => handleProbabilityChange(c.id, 'super_rare', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-sky-500/30 text-center font-mono text-xs text-sky-300"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-purple-400 block mb-1">Épico (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={probs.epic ?? 0}
                          onChange={e => handleProbabilityChange(c.id, 'epic', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-purple-500/30 text-center font-mono text-xs text-purple-300"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-amber-400 block mb-1">Lendário (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={probs.legendary ?? 0}
                          onChange={e => handleProbabilityChange(c.id, 'legendary', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-amber-500/30 text-center font-mono text-xs text-amber-300"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-rose-400 block mb-1">S. Lendário (%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={probs.super_legend ?? 0}
                          onChange={e => handleProbabilityChange(c.id, 'super_legend', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-rose-500/30 text-center font-mono text-xs text-rose-300"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] pt-1">
                      <span className={`font-mono font-bold ${isSumValid ? 'text-emerald-400' : 'text-rose-400'}`}>
                        Soma Padrão: {sum}% {isSumValid ? '✓' : '(Deve ser 100%)'}
                      </span>
                      {error && <span className="text-rose-400 font-bold">{error}</span>}
                    </div>

                    {/* Probabilidades Bônus com Anúncio */}
                    {c.adBonusProbabilities && (() => {
                      const adProbs = c.adBonusProbabilities;
                      const adSum = sumChestProbabilities(adProbs);
                      const isAdSumValid = Math.abs(adSum - 100) < 0.05;
                      const adError = validationErrors[`${c.id}_bonus`];
                      return (
                        <div className="pt-2.5 mt-1 border-t border-slate-800/80 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                              📺 Com Anúncio Patrocinado (Bônus de Drop)
                            </span>
                            <span className={`text-[11px] font-mono font-bold ${isAdSumValid ? 'text-emerald-400' : 'text-rose-400'}`}>
                              Soma: {adSum}% {isAdSumValid ? '✓' : '(Deve ser 100%)'}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                            {[
                              ['common', 'Comum', 'text-slate-300'],
                              ['rare', 'Raro', 'text-blue-300'],
                              ['super_rare', 'Super Raro', 'text-sky-300'],
                              ['epic', 'Épico', 'text-purple-300'],
                              ['legendary', 'Lendário', 'text-amber-300'],
                              ['super_legend', 'S. Lendário', 'text-rose-300'],
                            ].map(([rk, rl, rcls]) => (
                              <div key={rk}>
                                <label className="text-[9px] text-slate-500 block mb-0.5">{rl} (%)</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  value={adProbs[rk] ?? 0}
                                  onChange={e => handleProbabilityChange(c.id, rk, e.target.value, 'adBonusProbabilities')}
                                  className={`w-full px-2 py-1 rounded-lg bg-slate-900/90 border border-emerald-500/20 text-center font-mono text-[11px] ${rcls}`}
                                />
                              </div>
                            ))}
                          </div>
                          {adError && <span className="text-rose-400 font-bold text-[11px] block">{adError}</span>}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}

          {/* ABA 2: CASAS E DESCANSO */}
          {activeTab === 'houses' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Configure as 4 categorias de casas responsáveis pelo descanso e velocidade de recuperação:
              </p>

              {Object.values(config.houses).filter(h => h.id !== 'none').map(h => (
                <div key={h.id} className="bg-slate-950/80 p-4 rounded-2xl border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-2xl">{h.icon}</span>
                      <div>
                        <h4 className="font-bold text-sm text-white">{h.name}</h4>
                        <span className="text-[11px] text-slate-400">{h.description}</span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-900 text-xs">
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">Preço (USDT):</label>
                      <input
                        type="number"
                        value={h.costUsdt}
                        onChange={e => handleHouseChange(h.id, 'costUsdt', e.target.value)}
                        className="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 font-mono text-amber-300 text-center"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">Vagas de Descanso:</label>
                      <input
                        type="number"
                        value={h.slots}
                        onChange={e => handleHouseChange(h.id, 'slots', e.target.value)}
                        className="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 font-mono text-white text-center"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">Velocidade (1.0 = 100%):</label>
                      <input
                        type="number"
                        step="0.05"
                        value={h.recoverySpeedMultiplier}
                        onChange={e => handleHouseChange(h.id, 'recoverySpeedMultiplier', e.target.value)}
                        className="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 font-mono text-emerald-400 text-center font-bold"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ABA 3: ATRIBUTOS DAS RARIDADES */}
          {activeTab === 'rarities' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Ajuste os parâmetros base de mineração, energia e consumo de cada raridade:
              </p>

              {Object.keys(config.rarityAttributes).map(k => {
                const attr = config.rarityAttributes[k];
                return (
                  <div key={k} className="bg-slate-950/80 p-4 rounded-2xl border border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm" style={{ color: attr.color }}>
                        {attr.badge} ({attr.rarityName})
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-1">Prod. Mín (Coins/h)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={attr.coinsPerHourMin}
                          onChange={e => handleRarityAttrChange(k, 'coinsPerHourMin', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-slate-800 font-mono text-slate-200 text-center"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-1">Prod. Máx (Coins/h)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={attr.coinsPerHourMax}
                          onChange={e => handleRarityAttrChange(k, 'coinsPerHourMax', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-slate-800 font-mono text-emerald-300 text-center"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-1">Energia Máxima</label>
                        <input
                          type="number"
                          value={attr.maxEnergy}
                          onChange={e => handleRarityAttrChange(k, 'maxEnergy', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-slate-800 font-mono text-sky-300 text-center"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-400 block mb-1">Consumo/min</label>
                        <input
                          type="number"
                          step="0.1"
                          value={attr.energyDrainPerMinute}
                          onChange={e => handleRarityAttrChange(k, 'energyDrainPerMinute', e.target.value)}
                          className="w-full px-2 py-1.5 rounded-xl bg-slate-900 border border-slate-800 font-mono text-rose-300 text-center"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ABA 4: GERAL & COTAÇÃO */}
          {activeTab === 'general' && (
            <div className="bg-slate-950/80 p-4 rounded-2xl border border-slate-800 space-y-4">
              <h4 className="font-bold text-sm text-white">Parâmetros Globais do CryptoZombies</h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="text-slate-400 block mb-1">Limite Máximo de Combatentes Ativos:</label>
                  <input
                    type="number"
                    value={config.maxActiveMiners}
                    onChange={e => setConfig(prev => ({ ...prev, maxActiveMiners: parseInt(e.target.value) || 15 }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 font-mono font-bold text-amber-300"
                  />
                  <span className="text-[10px] text-slate-500 block mt-1">Padrão: 15 combatentes simultâneos.</span>
                </div>

                <div>
                  <label className="text-slate-400 block mb-1">Cotação da Coins (1 Coins em USDT):</label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.0001"
                    value={config.minerCoinUsdtRate}
                    onChange={e => setConfig(prev => ({ ...prev, minerCoinUsdtRate: parseFloat(e.target.value) || 0.01 }))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 font-mono font-bold text-emerald-400"
                  />
                  <span className="text-[10px] text-slate-500 block mt-1">Cotação oficial do projeto: <b>1 Coins = US$ 0,01</b>. Ajustável pelo administrador. Todos os cálculos de ROI e saques utilizam esta cotação.</span>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[11px]">
                <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800">
                  <span className="text-slate-400 block">Tesouraria USDT (On-Chain)</span>
                  <span className="font-mono text-emerald-400 font-bold break-all">0x51435A318BE0BBc9Bc0C3988511CFf0A4870Ae85</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800">
                  <span className="text-slate-400 block">Payback &amp; Projeção ROI</span>
                  <span className="font-mono text-amber-300 font-bold">90 dias (projeção até 120 dias)</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800">
                  <span className="text-slate-400 block">Anúncio Patrocinado</span>
                  <span className="font-mono text-sky-300 font-bold">Adsterra Native 1x1 • 15s</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800">
                  <span className="text-slate-400 block">Drop Baú Tóxico (Boss)</span>
                  <span className="font-mono text-purple-300 font-bold">2,00% (Comum) a 3,00% (S. Lend.)</span>
                </div>
              </div>
            </div>
          )}


          {/* ABA 5: UPGRADES E SIMULADOR */}
          {activeTab === 'upgrades' && (
            <div className="bg-slate-950/80 p-5 rounded-2xl border border-slate-800 space-y-5 text-left">
              <div>
                <h3 className="font-bold text-sm text-white flex items-center gap-2">
                  <Zap size={16} className="text-amber-400" />
                  <span>Configuração dos Upgrades de Energia & Heróis</span>
                </h3>
                <span className="text-xs text-slate-400">
                  Defina os custos em Coins e multiplicadores utilizados no Simulador de Upgrades e na economia real.
                </span>
              </div>

              {/* Upgrades de Energia */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-amber-300 uppercase">Custos das Melhorias de Energia (em Coins)</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                    <span className="text-slate-300 font-bold block">Energia Máxima (+10/20/30%):</span>
                    <div className="space-y-1 font-mono text-[11px]">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">+10%:</span>
                        <input
                          type="number"
                          value={config.upgradesConfig?.energyMaxTiers?.[1]?.costMiner || 15}
                          onChange={e => {
                            const val = parseInt(e.target.value) || 0;
                            setConfig(prev => {
                              const nextTiers = [...(prev.upgradesConfig?.energyMaxTiers || [])];
                              if (nextTiers[1]) nextTiers[1] = { ...nextTiers[1], costMiner: val };
                              return { ...prev, upgradesConfig: { ...prev.upgradesConfig, energyMaxTiers: nextTiers } };
                            });
                          }}
                          className="w-16 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-amber-300 font-bold"
                        />
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">+20%:</span>
                        <input
                          type="number"
                          value={config.upgradesConfig?.energyMaxTiers?.[2]?.costMiner || 35}
                          onChange={e => {
                            const val = parseInt(e.target.value) || 0;
                            setConfig(prev => {
                              const nextTiers = [...(prev.upgradesConfig?.energyMaxTiers || [])];
                              if (nextTiers[2]) nextTiers[2] = { ...nextTiers[2], costMiner: val };
                              return { ...prev, upgradesConfig: { ...prev.upgradesConfig, energyMaxTiers: nextTiers } };
                            });
                          }}
                          className="w-16 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-amber-300 font-bold"
                        />
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">+30%:</span>
                        <input
                          type="number"
                          value={config.upgradesConfig?.energyMaxTiers?.[3]?.costMiner || 60}
                          onChange={e => {
                            const val = parseInt(e.target.value) || 0;
                            setConfig(prev => {
                              const nextTiers = [...(prev.upgradesConfig?.energyMaxTiers || [])];
                              if (nextTiers[3]) nextTiers[3] = { ...nextTiers[3], costMiner: val };
                              return { ...prev, upgradesConfig: { ...prev.upgradesConfig, energyMaxTiers: nextTiers } };
                            });
                          }}
                          className="w-16 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-amber-300 font-bold"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                    <span className="text-slate-300 font-bold block">Redução Consumo (-10/20/30%):</span>
                    <div className="space-y-1 font-mono text-[11px]">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">-10%:</span>
                        <input
                          type="number"
                          value={config.upgradesConfig?.drainDiscountTiers?.[1]?.costMiner || 20}
                          onChange={e => {
                            const val = parseInt(e.target.value) || 0;
                            setConfig(prev => {
                              const nextTiers = [...(prev.upgradesConfig?.drainDiscountTiers || [])];
                              if (nextTiers[1]) nextTiers[1] = { ...nextTiers[1], costMiner: val };
                              return { ...prev, upgradesConfig: { ...prev.upgradesConfig, drainDiscountTiers: nextTiers } };
                            });
                          }}
                          className="w-16 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-emerald-400 font-bold"
                        />
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">-20%:</span>
                        <input
                          type="number"
                          value={config.upgradesConfig?.drainDiscountTiers?.[2]?.costMiner || 45}
                          onChange={e => {
                            const val = parseInt(e.target.value) || 0;
                            setConfig(prev => {
                              const nextTiers = [...(prev.upgradesConfig?.drainDiscountTiers || [])];
                              if (nextTiers[2]) nextTiers[2] = { ...nextTiers[2], costMiner: val };
                              return { ...prev, upgradesConfig: { ...prev.upgradesConfig, drainDiscountTiers: nextTiers } };
                            });
                          }}
                          className="w-16 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-emerald-400 font-bold"
                        />
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">-30%:</span>
                        <input
                          type="number"
                          value={config.upgradesConfig?.drainDiscountTiers?.[3]?.costMiner || 75}
                          onChange={e => {
                            const val = parseInt(e.target.value) || 0;
                            setConfig(prev => {
                              const nextTiers = [...(prev.upgradesConfig?.drainDiscountTiers || [])];
                              if (nextTiers[3]) nextTiers[3] = { ...nextTiers[3], costMiner: val };
                              return { ...prev, upgradesConfig: { ...prev.upgradesConfig, drainDiscountTiers: nextTiers } };
                            });
                          }}
                          className="w-16 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-emerald-400 font-bold"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                    <span className="text-slate-300 font-bold block">Velocidade Rec. (+15/30/50%):</span>
                    <div className="space-y-1 font-mono text-[11px]">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">+15%:</span>
                        <input
                          type="number"
                          value={config.upgradesConfig?.recoverySpeedTiers?.[1]?.costMiner || 15}
                          onChange={e => {
                            const val = parseInt(e.target.value) || 0;
                            setConfig(prev => {
                              const nextTiers = [...(prev.upgradesConfig?.recoverySpeedTiers || [])];
                              if (nextTiers[1]) nextTiers[1] = { ...nextTiers[1], costMiner: val };
                              return { ...prev, upgradesConfig: { ...prev.upgradesConfig, recoverySpeedTiers: nextTiers } };
                            });
                          }}
                          className="w-16 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-sky-400 font-bold"
                        />
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">+30%:</span>
                        <input
                          type="number"
                          value={config.upgradesConfig?.recoverySpeedTiers?.[2]?.costMiner || 35}
                          onChange={e => {
                            const val = parseInt(e.target.value) || 0;
                            setConfig(prev => {
                              const nextTiers = [...(prev.upgradesConfig?.recoverySpeedTiers || [])];
                              if (nextTiers[2]) nextTiers[2] = { ...nextTiers[2], costMiner: val };
                              return { ...prev, upgradesConfig: { ...prev.upgradesConfig, recoverySpeedTiers: nextTiers } };
                            });
                          }}
                          className="w-16 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-sky-400 font-bold"
                        />
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">+50%:</span>
                        <input
                          type="number"
                          value={config.upgradesConfig?.recoverySpeedTiers?.[3]?.costMiner || 65}
                          onChange={e => {
                            const val = parseInt(e.target.value) || 0;
                            setConfig(prev => {
                              const nextTiers = [...(prev.upgradesConfig?.recoverySpeedTiers || [])];
                              if (nextTiers[3]) nextTiers[3] = { ...nextTiers[3], costMiner: val };
                              return { ...prev, upgradesConfig: { ...prev.upgradesConfig, recoverySpeedTiers: nextTiers } };
                            });
                          }}
                          className="w-16 px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-sky-400 font-bold"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Upgrades de Nível dos Heróis */}
              <div className="space-y-3 pt-2 border-t border-slate-800">
                <h4 className="text-xs font-bold text-purple-300 uppercase">Parâmetros de Level Up dos Heróis</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="text-slate-400 block mb-1">Custo Base de Level Up (MINER):</label>
                    <input
                      type="number"
                      step="0.5"
                      value={config.upgradesConfig?.heroBaseUpgradeCost || 2.5}
                      onChange={e => {
                        const val = parseFloat(e.target.value) || 2.5;
                        setConfig(prev => ({
                          ...prev,
                          upgradesConfig: { ...prev.upgradesConfig, heroBaseUpgradeCost: val }
                        }));
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 font-mono font-bold text-purple-300"
                    />
                    <span className="text-[10px] text-slate-500 block mt-1">Custo inicial para Nv. 1 -&gt; Nv. 2.</span>
                  </div>

                  <div>
                    <label className="text-slate-400 block mb-1">Multiplicador Exponencial por Nível:</label>
                    <input
                      type="number"
                      step="0.1"
                      value={config.upgradesConfig?.heroUpgradeMultiplier || 1.6}
                      onChange={e => {
                        const val = parseFloat(e.target.value) || 1.6;
                        setConfig(prev => ({
                          ...prev,
                          upgradesConfig: { ...prev.upgradesConfig, heroUpgradeMultiplier: val }
                        }));
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 font-mono font-bold text-purple-300"
                    />
                    <span className="text-[10px] text-slate-500 block mt-1">Fator de escala de custo por nível.</span>
                  </div>
                </div>
              </div>

            </div>
          )}

          {/* ABA 6: MONETIZAÇÃO & ANÚNCIOS RECOMPENSADOS */}
          {activeTab === 'monetization' && (
            <AdminAdsMonetizationTab
              config={config}
              onConfigChange={setConfig}
              validationErrors={validationErrors}
            />
          )}

          {/* ABA 7: BAÚS DE CONSTRUÇÃO (APARIÇÃO POR CICLO DE 1 HORA) */}
          {activeTab === 'construction' && (
            <AdminConstructionChestsTab
              config={config}
              onConfigChange={setConfig}
              miners={miners}
            />
          )}

          {/* ABA 8: MAPAS INDIVIDUAIS & JAZIDAS */}
          {activeTab === 'maps' && (
            <AdminIndividualMapsTab
              onMapUpdated={(newMap) => {
                if (typeof window !== 'undefined') {
                  window.dispatchEvent(new CustomEvent('cripto_myners_map_updated_externally', { detail: newMap }));
                }
              }}
            />
          )}

          {/* ABA 9: FERRAMENTAS DE CALIBRAÇÃO, RESPAWN & BLOQUEIOS */}
          {activeTab === 'tools' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-1">
                <h3 className="font-arcade text-xs sm:text-sm text-amber-400">
                  FERRAMENTAS DE CALIBRAÇÃO & EDITOR DO MAPA
                </h3>
                <p className="text-xs text-slate-400">
                  Acesse os modais administrativos de configuração do mapa quando precisar ajustar respawns, bloqueios, sombras ou testar o Boss.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onOpenSpawnZones) onOpenSpawnZones();
                  }}
                  className="p-4 rounded-2xl bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-500/40 text-left space-y-1.5 transition cursor-pointer"
                >
                  <div className="font-arcade text-xs text-emerald-300">🎯 Mapa de Respawns</div>
                  <p className="text-[11px] text-slate-300">
                    Editar zonas de nascimento de Zumbis e pontos de respawn dos Heróis.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onToggleCollisionEditor) onToggleCollisionEditor();
                  }}
                  className={`p-4 rounded-2xl border text-left space-y-1.5 transition cursor-pointer ${
                    isCollisionEditorOpen
                      ? 'bg-amber-500/20 border-amber-400'
                      : 'bg-amber-950/35 hover:bg-amber-900/45 border-amber-500/40'
                  }`}
                >
                  <div className="font-arcade text-xs text-amber-300">
                    🧱 {isCollisionEditorOpen ? 'Desativar Bloqueios' : 'Desenhar Bloqueios'}
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Abrir toolbar e pintar células bloqueadas e caminhos diretamente no mapa.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onOpenTowerModal) onOpenTowerModal();
                  }}
                  className="p-4 rounded-2xl bg-sky-950/40 hover:bg-sky-900/50 border border-sky-500/40 text-left space-y-1.5 transition cursor-pointer"
                >
                  <div className="font-arcade text-xs text-sky-300">🗼 Torre & Sombra</div>
                  <p className="text-[11px] text-slate-300">
                    Abrir calibrador manual da posição e sombra da Torre.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onOpenBillboardModal) onOpenBillboardModal();
                  }}
                  className="p-4 rounded-2xl bg-teal-950/40 hover:bg-teal-900/50 border border-teal-500/40 text-left space-y-1.5 transition cursor-pointer"
                >
                  <div className="font-arcade text-xs text-teal-300">🪧 Sombra Outdoor</div>
                  <p className="text-[11px] text-slate-300">
                    Abrir calibrador da sombra retangular do Outdoor.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (onToggleBossTest) onToggleBossTest();
                  }}
                  className="p-4 rounded-2xl bg-rose-950/40 hover:bg-rose-900/50 border border-rose-500/40 text-left space-y-1.5 transition cursor-pointer"
                >
                  <div className="font-arcade text-xs text-rose-300">
                    ⚡ {isBossActiveNow ? 'Encerrar Boss (Teste)' : 'Testar Invasão do Boss'}
                  </div>
                  <p className="text-[11px] text-slate-300">
                    Força início ou encerramento imediato da invasão do Boss Mutante para testes.
                  </p>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'withdrawals' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-arcade text-xs text-emerald-300">APROVAÇÃO MANUAL DE SAQUES (USDT)</h4>
                  <p className="text-[11px] text-slate-400">
                    Envie o USDT líquido para a carteira do jogador, cole o txHash abaixo e clique em Aprovar. Em caso de erro, recuse para estornar os Coins automaticamente.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadWithdrawals}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                >
                  Atualizar
                </button>
              </div>

              {withdrawalFeedback && (
                <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs">
                  {withdrawalFeedback}
                </div>
              )}

              {loadingWithdrawals ? (
                <div className="p-6 text-center text-xs text-slate-400">Carregando saques pendentes...</div>
              ) : pendingWithdrawals.length === 0 ? (
                <div className="p-6 text-center rounded-2xl bg-slate-950/60 border border-slate-800 text-xs text-slate-400">
                  Nenhum saque pendente no momento.
                </div>
              ) : (
                <div className="space-y-3">
                  {pendingWithdrawals.map((w) => (
                    <div key={w.id} className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-slate-400">Conta: </span>
                          <b className="font-mono text-white">{w.wallet_address}</b>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/40 font-mono font-bold">
                          US$ {Number(w.net_usdt || 0).toFixed(2)} líquido (taxa {Number(w.tax_pct || 0)}%)
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Coins debitadas: <b className="text-amber-300 font-mono">{Number(w.amount_mnc || 0).toLocaleString('pt-BR')}</b> • Solicitado em: {new Date(w.created_at).toLocaleString('pt-BR')}
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          placeholder="Cole o txHash do pagamento enviado (0x...)"
                          value={payoutHashMap[w.id] || ''}
                          onChange={(e) => setPayoutHashMap(prev => ({ ...prev, [w.id]: e.target.value }))}
                          className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono text-xs"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await settleWithdrawalOnServer(w.id, 'completed', payoutHashMap[w.id] || null);
                            if (res?.ok) {
                              setWithdrawalFeedback(`Saque ${w.id.slice(0, 8)} marcado como pago!`);
                              loadWithdrawals();
                            } else {
                              setWithdrawalFeedback(`Erro: ${res?.error || 'verifique permissão admin'}`);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-bold cursor-pointer"
                        >
                          Marcar Pago
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await settleWithdrawalOnServer(w.id, 'failed', null);
                            if (res?.ok) {
                              setWithdrawalFeedback(`Saque ${w.id.slice(0, 8)} recusado e Coins estornadas!`);
                              loadWithdrawals();
                            } else {
                              setWithdrawalFeedback(`Erro: ${res?.error || 'verifique permissão admin'}`);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-rose-900/60 hover:bg-rose-800 text-rose-200 border border-rose-500/40 font-bold cursor-pointer"
                        >
                          Recusar & Estornar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ABA 11: USUÁRIOS CADASTRADOS, VALOR COMPRADO E MINERAÇÃO DIÁRIA */}
          {activeTab === 'users' && (() => {
            const q = usersSearch.trim().toLowerCase();
            const filteredUsers = adminUsers.filter((u) => {
              if (!q) return true;
              const hay = `${u.player_name || ''} ${u.email || ''} ${u.wallet_address || ''}`.toLowerCase();
              return hay.includes(q);
            });
            const totalPurchased = adminUsers.reduce((acc, u) => acc + Number(u.onchain_purchased_usdt || 0), 0);
            const totalInvested = adminUsers.reduce((acc, u) => acc + Number(u.total_invested || 0), 0);
            const totalDailyMining = adminUsers.reduce((acc, u) => acc + Number(u.estimated_daily_mining_coins || 0), 0);
            const totalClaimed24h = adminUsers.reduce((acc, u) => acc + Number(u.claimed_24h_coins || 0), 0);

            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-arcade text-xs text-sky-400">USUÁRIOS CADASTRADOS, COMPRAS &amp; MINERAÇÃO DIÁRIA</h4>
                    <p className="text-[11px] text-slate-400">
                      Acompanhe cada conta registrada, valor comprado em USDT e produção diária de Coins.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadAdminUsers}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white font-bold cursor-pointer flex items-center gap-1.5"
                  >
                    <RefreshCw size={13} className={loadingUsers ? 'animate-spin' : ''} />
                    <span>Atualizar</span>
                  </button>
                </div>

                {/* Cards de Resumo */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800">
                    <span className="text-[10px] text-slate-400 block">USUÁRIOS CADASTRADOS</span>
                    <span className="font-arcade text-lg text-white font-bold">{adminUsers.length}</span>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-950/80 border border-emerald-500/30">
                    <span className="text-[10px] text-slate-400 block">COMPRADO ON-CHAIN (USDT)</span>
                    <span className="font-arcade text-lg text-emerald-400 font-bold">US$ {totalPurchased.toFixed(2)}</span>
                    <span className="text-[10px] text-slate-500 block">Investido perfil: US$ {totalInvested.toFixed(2)}</span>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-950/80 border border-amber-500/30">
                    <span className="text-[10px] text-slate-400 block">MINERAÇÃO DIÁRIA (ESTIM.)</span>
                    <span className="font-arcade text-lg text-amber-400 font-bold">{totalDailyMining.toFixed(1)} Coins</span>
                    <span className="text-[10px] text-slate-500 block">Capacidade 24h dos heróis</span>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-950/80 border border-sky-500/30">
                    <span className="text-[10px] text-slate-400 block">COLETADO (ÚLTIMAS 24H)</span>
                    <span className="font-arcade text-lg text-sky-400 font-bold">{totalClaimed24h.toFixed(1)} Coins</span>
                    <span className="text-[10px] text-slate-500 block">Claims reais nas últimas 24h</span>
                  </div>
                </div>

                {/* Busca */}
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    value={usersSearch}
                    onChange={(e) => setUsersSearch(e.target.value)}
                    placeholder="Filtrar por nome, e-mail ou endereço da carteira..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white"
                  />
                </div>

                {usersError && (
                  <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs">
                    Erro ao carregar usuários: <b>{usersError}</b>.
                    {usersError.includes('rpc_admin_users_overview') && (
                      <span className="block mt-1 text-slate-300">
                        Execute o arquivo <code className="text-amber-300">supabase/admin_users_overview.sql</code> no SQL Editor do Supabase para ativar esta visão.
                      </span>
                    )}
                  </div>
                )}

                {loadingUsers ? (
                  <div className="p-6 text-center text-xs text-slate-400">Carregando usuários cadastrados...</div>
                ) : filteredUsers.length === 0 ? (
                  <div className="p-6 text-center rounded-2xl bg-slate-950/60 border border-slate-800 text-xs text-slate-400">
                    Nenhum usuário encontrado.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/70">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800 bg-slate-900/70">
                        <tr>
                          <th className="py-2.5 px-3">Usuário / E-mail / Wallet</th>
                          <th className="py-2.5 px-3">Valor Comprado</th>
                          <th className="py-2.5 px-3">Saldo Atual</th>
                          <th className="py-2.5 px-3">Mineração Diária</th>
                          <th className="py-2.5 px-3">Cadastro / Último Acesso</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {filteredUsers.map((u) => (
                          <tr key={u.wallet_address} className="hover:bg-slate-900/40">
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-white">{u.player_name || 'Comandante'}</div>
                              {u.email && <div className="text-[11px] text-sky-300">{u.email}</div>}
                              <div className="text-[10px] font-mono text-slate-500 truncate max-w-[200px]" title={u.wallet_address}>
                                {u.wallet_address}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-mono font-bold text-emerald-400">
                                US$ {Number(u.onchain_purchased_usdt || 0).toFixed(2)}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {Number(u.deposits_count || 0)} dep. • Inv: US$ {Number(u.total_invested || 0).toFixed(2)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono">
                              <div className="text-amber-300 font-bold">
                                {Number(u.mnc_balance || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} Coins
                              </div>
                              <div className="text-[10px] text-slate-400">
                                US$ {Number(u.usdt_balance || 0).toFixed(2)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-mono font-bold text-amber-400">
                                ~{Number(u.estimated_daily_mining_coins || 0).toFixed(2)} Coins/dia
                              </div>
                              <div className="text-[10px] text-sky-300">
                                Coletado 24h: {Number(u.claimed_24h_coins || 0).toFixed(2)} • {Number(u.active_heroes_count || 0)}/{Number(u.heroes_count || 0)} heróis
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-[10px] text-slate-400 whitespace-nowrap">
                              <div>Cad: {u.created_at ? new Date(u.created_at).toLocaleDateString('pt-BR') : '-'}</div>
                              <div>Últ: {u.last_login_at ? new Date(u.last_login_at).toLocaleString('pt-BR') : '-'}</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}

          {/* ABA 12: POOL DE LIQUIDEZ */}
          {activeTab === 'liquidity' && (() => {
            const coinRate = Number(config.minerCoinUsdtRate || 0.01);
            const depositsUsdt = Number(liquidityPool?.total_deposits_usdt || 0);
            const paidOutUsdt = Number(liquidityPool?.paid_withdrawals_usdt || 0);
            const pendingOutUsdt = Number(liquidityPool?.pending_withdrawals_usdt || 0);
            const playersUsdt = Number(liquidityPool?.players_usdt_balance || 0);
            const playersCoins = Number(liquidityPool?.players_coins_balance || 0);
            const playersCoinsInUsdt = playersCoins * coinRate;
            const totalLiabilityUsdt = pendingOutUsdt + playersUsdt + playersCoinsInUsdt;
            const netPoolBookUsdt = depositsUsdt - paidOutUsdt;
            const onChainUsdt = Number(treasuryOnChain?.usdtBsc || 0);
            const onChainBnb = Number(treasuryOnChain?.bnbBsc || 0);
            const effectiveReserveUsdt = onChainUsdt > 0 ? onChainUsdt : Math.max(0, netPoolBookUsdt);
            const coveragePct = totalLiabilityUsdt > 0 ? Math.min(999, (effectiveReserveUsdt / totalLiabilityUsdt) * 100) : 100;

            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-arcade text-xs text-cyan-400">POOL DE LIQUIDEZ &amp; RESERVA DO JOGO</h4>
                    <p className="text-[11px] text-slate-400">
                      Acompanhe em tempo real o saldo on-chain da tesouraria, entradas verificadas, saques e passivo em Coins/USDT.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadLiquidityPool}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white font-bold cursor-pointer flex items-center gap-1.5"
                  >
                    <RefreshCw size={13} className={loadingLiquidity ? 'animate-spin' : ''} />
                    <span>Atualizar Pool</span>
                  </button>
                </div>

                {/* Tesouraria On-Chain ao Vivo (BSC) */}
                <div className="p-4 rounded-2xl bg-slate-950/90 border border-cyan-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400 block">
                      TESOURARIA ON-CHAIN (BNB SMART CHAIN)
                    </span>
                    <div className="font-mono text-xs text-slate-300 mt-0.5 break-all">
                      {treasuryOnChain?.treasuryAddress || '0x51435A318BE0BBc9Bc0C3988511CFf0A4870Ae85'}
                    </div>
                    <a
                      href={`https://bscscan.com/address/${treasuryOnChain?.treasuryAddress || '0x51435A318BE0BBc9Bc0C3988511CFf0A4870Ae85'}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] text-sky-400 hover:underline inline-block mt-1"
                    >
                      Abrir no BscScan ↗
                    </a>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <div className="text-right">
                      <span className="text-[10px] text-slate-400 block">Saldo USDT (BEP-20)</span>
                      <span className="font-arcade text-lg text-emerald-400 font-bold">
                        US$ {onChainUsdt.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="text-right border-l border-slate-800 pl-4">
                      <span className="text-[10px] text-slate-400 block">Gás (BNB)</span>
                      <span className="font-mono text-sm text-amber-300 font-bold">
                        {onChainBnb.toFixed(4)} BNB
                      </span>
                    </div>
                  </div>
                </div>

                {/* Cards da Pool no Banco */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="p-3 rounded-2xl bg-slate-950/80 border border-emerald-500/30">
                    <span className="text-[10px] text-slate-400 block">ENTRADAS VERIFICADAS</span>
                    <span className="font-arcade text-lg text-emerald-400 font-bold">US$ {depositsUsdt.toFixed(2)}</span>
                    <span className="text-[10px] text-slate-500 block">{Number(liquidityPool?.deposits_count || 0)} depósitos on-chain</span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-950/80 border border-rose-500/30">
                    <span className="text-[10px] text-slate-400 block">SAQUES PAGOS</span>
                    <span className="font-arcade text-lg text-rose-400 font-bold">US$ {paidOutUsdt.toFixed(2)}</span>
                    <span className="text-[10px] text-slate-500 block">{Number(liquidityPool?.paid_withdrawals_count || 0)} liquidações</span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-950/80 border border-amber-500/30">
                    <span className="text-[10px] text-slate-400 block">SAQUES PENDENTES</span>
                    <span className="font-arcade text-lg text-amber-400 font-bold">US$ {pendingOutUsdt.toFixed(2)}</span>
                    <span className="text-[10px] text-slate-500 block">{Number(liquidityPool?.pending_withdrawals_count || 0)} aguardando envio</span>
                  </div>

                  <div className="p-3 rounded-2xl bg-slate-950/80 border border-sky-500/30">
                    <span className="text-[10px] text-slate-400 block">SALDO LÍQUIDO (LIVRO)</span>
                    <span className={`font-arcade text-lg font-bold ${netPoolBookUsdt >= 0 ? 'text-sky-400' : 'text-rose-400'}`}>
                      US$ {netPoolBookUsdt.toFixed(2)}
                    </span>
                    <span className="text-[10px] text-slate-500 block">Entradas − Saques Pagos</span>
                  </div>
                </div>

                {/* Passivo em Circulação & Cobertura */}
                <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-white">Passivo em Circulação vs. Cobertura da Pool</span>
                    <span className={`font-mono font-bold px-2.5 py-0.5 rounded-full border ${
                      coveragePct >= 100
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                        : coveragePct >= 60
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                          : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                    }`}>
                      Cobertura: {coveragePct.toFixed(1)}%
                    </span>
                  </div>

                  <div className="w-full h-2.5 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
                    <div
                      className={`h-full transition-all ${
                        coveragePct >= 100 ? 'bg-emerald-500' : coveragePct >= 60 ? 'bg-amber-500' : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(2, coveragePct))}%` }}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-[11px]">
                    <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                      <span className="text-slate-400 block">Coins em Carteira (Jogadores)</span>
                      <span className="font-mono text-amber-300 font-bold">
                        {playersCoins.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} Coins (US$ {playersCoinsInUsdt.toFixed(2)})
                      </span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                      <span className="text-slate-400 block">USDT em Carteira (Jogadores)</span>
                      <span className="font-mono text-emerald-300 font-bold">US$ {playersUsdt.toFixed(2)}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
                      <span className="text-slate-400 block">Passivo Total Estimado</span>
                      <span className="font-mono text-white font-bold">US$ {totalLiabilityUsdt.toFixed(2)}</span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        {/* FEEDBACK DE SALVAMENTO */}
        {saveSuccess && (
          <div className="mb-2 p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
            <CheckCircle2 size={16} />
            <span>Configurações salvas com sucesso! O simulador e a economia do jogo foram atualizados.</span>
          </div>
        )}

        {/* RODAPÉ DE AÇÃO ADMIN */}
        <div className="pt-3 border-t border-slate-800 flex items-center justify-between shrink-0">
          <button
            onClick={handleReset}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-bold transition cursor-pointer"
          >
            <RotateCcw size={14} />
            <span>Restaurar Padrões</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition cursor-pointer"
            >
              Cancelar
            </button>
            <button
              onClick={handleSave}
              disabled={hasErrors}
              className={`flex items-center gap-1.5 px-5 py-2 rounded-xl font-arcade text-xs font-bold transition shadow-md ${
                !hasErrors
                  ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 text-slate-950 cursor-pointer'
                  : 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
              }`}
            >
              <Save size={15} />
              <span>SALVAR CONFIGURAÇÃO</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}
