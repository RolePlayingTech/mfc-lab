import type { TranslationDictionary } from '../i18n/types.ts';
import type { SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';
import type { ReactorPartId, StudioTheme } from './types.ts';

interface Reactor2DFallbackProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  studioTheme: StudioTheme;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  t: TranslationDictionary;
}

export function Reactor2DFallback({
  config,
  snapshot,
  studioTheme,
  selectedPart,
  onSelectPart,
  t,
}: Reactor2DFallbackProps) {
  const isLight = studioTheme === 'light';
  const isAirCathode = config.topology === 'air-cathode-mfc';
  const voltageMv = (snapshot.outputs.voltageV * 1000).toFixed(1);
  const currentMa = (snapshot.outputs.currentA * 1000).toFixed(2);
  const powerDensityMw = (snapshot.outputs.powerDensityWpm2 * 1000).toFixed(1);
  const codMgL = (snapshot.state.codKgPerM3 * 1000).toFixed(0);
  const biofilmWidth = snapshot.biofilmCoverage <= 0 ? 0 : 10 + snapshot.biofilmCoverage * 24;

  const strokePrimary = isLight ? '#334155' : '#64748b';
  const textPrimary = isLight ? '#0f172a' : '#e2e8f0';
  const textMuted = isLight ? '#475569' : '#94a3b8';

  const strokeFor = (part: ReactorPartId, fallback: string) =>
    selectedPart === part ? '#0284c7' : fallback;

  return (
    <div
      className={`fallback-2d-container ${isLight ? 'theme-light' : 'theme-dark'}`}
      role="region"
      aria-label={t.research.twoDFallback}
    >
      <svg viewBox="0 0 660 350" className="fallback-2d-svg">
        {/* External Circuit Path */}
        <path
          d={isAirCathode ? 'M 190 120 L 190 52 L 470 52 L 470 120' : 'M 155 125 L 155 52 L 505 52 L 505 125'}
          fill="none"
          stroke={strokeFor('externalCircuit', '#0ea5e9')}
          strokeWidth="4"
          className="clickable-svg"
          onClick={() => onSelectPart('externalCircuit')}
        />
        <rect
          x="265"
          y="30"
          width="130"
          height="42"
          rx="6"
          fill={isLight ? '#ffffff' : '#1e293b'}
          stroke={strokeFor('externalCircuit', '#0284c7')}
          strokeWidth="2"
          className="clickable-svg"
          onClick={() => onSelectPart('externalCircuit')}
        />
        <text x="330" y="48" textAnchor="middle" fill={textPrimary} fontSize="12" fontWeight="700">
          {voltageMv} mV · {currentMa} mA
        </text>
        <text x="330" y="64" textAnchor="middle" fill="#0284c7" fontSize="11">
          {powerDensityMw} mW/m² · e⁻ →
        </text>

        {isAirCathode ? (
          <>
            {/* Single-Chamber Membraneless Air-Cathode MFC */}
            <rect
              x="120"
              y="110"
              width="350"
              height="190"
              rx="10"
              fill={isLight ? '#dbeafe' : '#1f2937'}
              fillOpacity={isLight ? 0.5 : 0.85}
              stroke={strokeFor('anodeChamber', strokePrimary)}
              strokeWidth="2.5"
              className="clickable-svg"
              onClick={() => onSelectPart('anodeChamber')}
            />
            {/* Anode Electrode */}
            <rect
              x="176"
              y="135"
              width="28"
              height="140"
              rx="4"
              fill="#1f2937"
              stroke={strokeFor('anodeElectrode', '#475569')}
              strokeWidth="2"
              className="clickable-svg"
              onClick={() => onSelectPart('anodeElectrode')}
            />
            {/* Biofilm */}
            <rect
              x="204"
              y="142"
              width={biofilmWidth}
              height="126"
              rx="5"
              fill="#65a30d"
              fillOpacity="0.82"
              stroke={strokeFor('biofilm', '#4d7c0f')}
              strokeWidth="1.5"
              className="clickable-svg"
              onClick={() => onSelectPart('biofilm')}
            />
            {/* Air-Cathode Catalyst + GDL on right wall */}
            <rect
              x="454"
              y="130"
              width="26"
              height="150"
              rx="3"
              fill="#64748b"
              stroke={strokeFor('cathodeElectrode', '#334155')}
              strokeWidth="2.5"
              className="clickable-svg"
              onClick={() => onSelectPart('cathodeElectrode')}
            />
            {/* Ambient Air O2 Zone */}
            <rect
              x="488"
              y="128"
              width="95"
              height="154"
              rx="8"
              fill="none"
              stroke="#0284c7"
              strokeDasharray="5 4"
              strokeWidth="1.5"
              className="clickable-svg"
              onClick={() => onSelectPart('airCathodeWindow')}
            />
            <text x="535" y="195" textAnchor="middle" fill="#0284c7" fontSize="13" fontWeight="700">
              O₂ (Air)
            </text>
            <text x="535" y="214" textAnchor="middle" fill={textMuted} fontSize="11">
              GDL / PTFE
            </text>
            <text x="325" y="210" textAnchor="middle" fill="#dc2626" fontSize="12" fontWeight="600">
              H⁺ / cations →
            </text>
            <text x="295" y="324" textAnchor="middle" fill={textPrimary} fontSize="12">
              {t.reactorParts.anodeChamber} ({codMgL} mg/L COD · {(config.electrodeSpacingM * 100).toFixed(1)} cm)
            </text>
          </>
        ) : (
          <>
            {/* Dual-Chamber H-Cell MFC */}
            <rect
              x="80"
              y="110"
              width="240"
              height="190"
              rx="10"
              fill={isLight ? '#fef3c7' : '#292524'}
              fillOpacity={isLight ? 0.55 : 0.85}
              stroke={strokeFor('anodeChamber', strokePrimary)}
              strokeWidth="2.5"
              className="clickable-svg"
              onClick={() => onSelectPart('anodeChamber')}
            />
            <rect
              x="340"
              y="110"
              width="240"
              height="190"
              rx="10"
              fill={isLight ? '#e0f2fe' : '#0c2738'}
              fillOpacity={isLight ? 0.65 : 0.85}
              stroke={strokeFor('cathodeChamber', strokePrimary)}
              strokeWidth="2.5"
              className="clickable-svg"
              onClick={() => onSelectPart('cathodeChamber')}
            />
            {/* PEM Membrane */}
            <rect
              x="320"
              y="110"
              width="20"
              height="190"
              fill="#a5b4fc"
              stroke={strokeFor('membrane', '#6366f1')}
              strokeWidth="2"
              className="clickable-svg"
              onClick={() => onSelectPart('membrane')}
            />
            {/* Anode */}
            <rect
              x="140"
              y="138"
              width="26"
              height="136"
              rx="4"
              fill="#1f2937"
              stroke={strokeFor('anodeElectrode', '#475569')}
              strokeWidth="2"
              className="clickable-svg"
              onClick={() => onSelectPart('anodeElectrode')}
            />
            {/* Biofilm */}
            <rect
              x="166"
              y="145"
              width={biofilmWidth}
              height="122"
              rx="5"
              fill="#65a30d"
              fillOpacity="0.82"
              stroke={strokeFor('biofilm', '#4d7c0f')}
              strokeWidth="1.5"
              className="clickable-svg"
              onClick={() => onSelectPart('biofilm')}
            />
            {/* Cathode */}
            <rect
              x="492"
              y="138"
              width="26"
              height="136"
              rx="4"
              fill="#64748b"
              stroke={strokeFor('cathodeElectrode', '#334155')}
              strokeWidth="2"
              className="clickable-svg"
              onClick={() => onSelectPart('cathodeElectrode')}
            />
            <text x="330" y="210" textAnchor="middle" fill="#dc2626" fontSize="12" fontWeight="700">
              H⁺ →
            </text>
            <text x="200" y="324" textAnchor="middle" fill={textPrimary} fontSize="12">
              {t.reactorParts.anodeChamber} ({codMgL} mg/L COD)
            </text>
            <text x="460" y="324" textAnchor="middle" fill={textPrimary} fontSize="12">
              {t.reactorParts.cathodeChamber} (O₂)
            </text>
          </>
        )}
      </svg>
    </div>
  );
}
