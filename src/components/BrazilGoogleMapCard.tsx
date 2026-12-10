/// <reference types="google.maps" />
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  APIProvider,
  APILoadingStatus,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Building2,
  LocateFixed,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Plus,
  RotateCcw,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  BRAZIL_CITY_COORDS,
  BRAZIL_STATES,
  BRAZIL_UF_CENTROIDS,
  normalizeGeoName,
} from '../data/brazilGeo';
import type { EquipeRecord } from '../types/operations';
import {
  classifyEquipeStatus,
  createEmptyEquipeStatusCounts,
  DEFAULT_EQUIPE_STATUS_FILTERS,
  normalizeEquipeMatchKey,
  type EquipeStatusCategory,
} from '../utils/equipeStatus';
import { EquipeStatusFilterBar } from './EquipeStatusFilterBar';
import type { GeoBubbleItem } from './VolumetriaCharts';

interface MappedGeoCity extends GeoBubbleItem {
  x: number;
  y: number;
  lat: number;
  lng: number;
}

export interface EquipeFieldPreviewMember {
  name: string;
  situacao: string;
  funcao: string;
  veiculo: string;
  category: EquipeStatusCategory;
}

export interface MappedCmMarker {
  key: string;
  kind?: 'cm' | 'field';
  cm: string;
  uf: string;
  personnelCount: number;
  vacancyCount: number;
  totalSelectedCount: number;
  ativoCount: number;
  atestadoCount: number;
  aContratarCount: number;
  reposicaoCount: number;
  cities: Array<{ name: string; count: number }>;
  cms?: string[];
  teamPreview?: EquipeFieldPreviewMember[];
  x: number;
  y: number;
  lat: number;
  lng: number;
}

const BRAZIL_CENTER = { lat: -14.235, lng: -51.9253 };
const BRAZIL_DEFAULT_ZOOM = 4;
const MAX_VISIBLE_MARKERS = 350;
const Z_INDEX_SELECTED = 1000;
const Z_INDEX_HOVER = 999;
const Z_INDEX_CM = 1200;

function svgCoordToLatLng(x: number, y: number): { lat: number; lng: number } {
  return {
    lat: Number((-0.087528 * y + 6.80157).toFixed(5)),
    lng: Number((0.087493 * x - 76.121319).toFixed(5)),
  };
}

function extractCmCandidates(cmRaw: string): string[] {
  const candidates: string[] = [];
  const full = normalizeEquipeMatchKey(cmRaw);
  if (full) candidates.push(full);

  const stripped = full
    .replace(/^(CM|BASE|POLO|FILIAL|REGIONAL|AREA|MACROAREA)\s+/, '')
    .trim();
  if (stripped && !candidates.includes(stripped)) {
    candidates.push(stripped);
  }

  for (const part of cmRaw.split(/[-/|]/)) {
    const cleaned = normalizeEquipeMatchKey(part).replace(/^(CM|BASE|POLO)\s+/, '').trim();
    if (cleaned && cleaned.length >= 3 && !candidates.includes(cleaned)) {
      candidates.push(cleaned);
    }
  }

  return candidates;
}

function buildCmMarkers(
  equipes: EquipeRecord[],
  selectedUfSet: Set<string>,
  selectedStatuses: EquipeStatusCategory[]
): MappedCmMarker[] {
  interface Accum {
    key: string;
    labelCounts: Map<string, number>;
    ufCounts: Map<string, number>;
    cityMap: Map<string, { label: string; count: number }>;
    cityCoordSumX: number;
    cityCoordSumY: number;
    cityCoordWeight: number;
    personnelCount: number;
    vacancyCount: number;
    ativoCount: number;
    atestadoCount: number;
    aContratarCount: number;
    reposicaoCount: number;
  }

  const statusSet = new Set(selectedStatuses);
  const groups = new Map<string, Accum>();

  for (const row of equipes) {
    const cmRaw = (row.cm || row.macroarea || '').trim();
    const cmNorm = normalizeEquipeMatchKey(cmRaw);
    if (!cmNorm || cmNorm === 'SEM CM' || cmNorm === 'NAO INFORMADO' || cmNorm === 'N A') {
      continue;
    }

    const uf = (row.uf || '').trim().toUpperCase();
    if (selectedUfSet.size > 0 && uf && !selectedUfSet.has(uf)) {
      continue;
    }

    const category = classifyEquipeStatus(row);
    if (category === 'INATIVO') continue;

    let acc = groups.get(cmNorm);
    if (!acc) {
      acc = {
        key: cmNorm,
        labelCounts: new Map(),
        ufCounts: new Map(),
        cityMap: new Map(),
        cityCoordSumX: 0,
        cityCoordSumY: 0,
        cityCoordWeight: 0,
        personnelCount: 0,
        vacancyCount: 0,
        ativoCount: 0,
        atestadoCount: 0,
        aContratarCount: 0,
        reposicaoCount: 0,
      };
      groups.set(cmNorm, acc);
    }

    acc.labelCounts.set(cmRaw, (acc.labelCounts.get(cmRaw) || 0) + 1);
    if (uf) {
      acc.ufCounts.set(uf, (acc.ufCounts.get(uf) || 0) + 1);
    }

    if (category === 'ATIVO') acc.ativoCount += 1;
    else if (category === 'ATESTADO') acc.atestadoCount += 1;
    else if (category === 'A_CONTRATAR') acc.aContratarCount += 1;
    else if (category === 'REPOSICAO') acc.reposicaoCount += 1;

    const cityRaw = (row.cidadeAtuacao || '').trim();
    const cityNorm = normalizeEquipeMatchKey(cityRaw);
    if (cityNorm) {
      const pt =
        (uf ? BRAZIL_CITY_COORDS[`${uf}|${cityNorm}`] : undefined) ||
        (uf ? BRAZIL_CITY_COORDS[`${uf}|${normalizeGeoName(cityRaw)}`] : undefined);
      if (pt) {
        acc.cityCoordSumX += pt[0];
        acc.cityCoordSumY += pt[1];
        acc.cityCoordWeight += 1;
      }
    }

    if (statusSet.has(category)) {
      if (category === 'A_CONTRATAR' || category === 'REPOSICAO') {
        acc.vacancyCount += 1;
      } else {
        acc.personnelCount += 1;
      }
      if (cityNorm) {
        const cityEntry = acc.cityMap.get(cityNorm) || { label: cityRaw, count: 0 };
        cityEntry.count += 1;
        acc.cityMap.set(cityNorm, cityEntry);
      }
    }
  }

  const rawMarkers: MappedCmMarker[] = [];

  for (const acc of groups.values()) {
    const totalSelectedCount = acc.personnelCount + acc.vacancyCount;
    if (totalSelectedCount === 0) continue;

    const displayLabel =
      Array.from(acc.labelCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || acc.key;
    const sortedUfs = Array.from(acc.ufCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([u]) => u);
    const primaryUf = sortedUfs[0] || '';

    let resolvedPt: [number, number] | null = null;
    const candidates = extractCmCandidates(displayLabel);

    for (const ufCode of sortedUfs) {
      for (const cand of candidates) {
        const pt = BRAZIL_CITY_COORDS[`${ufCode}|${cand}`];
        if (pt) {
          resolvedPt = pt;
          break;
        }
      }
      if (resolvedPt) break;
    }

    if (!resolvedPt && acc.cityCoordWeight > 0) {
      resolvedPt = [
        Number((acc.cityCoordSumX / acc.cityCoordWeight).toFixed(2)),
        Number((acc.cityCoordSumY / acc.cityCoordWeight).toFixed(2)),
      ];
    }

    if (!resolvedPt && primaryUf && BRAZIL_UF_CENTROIDS[primaryUf]) {
      resolvedPt = BRAZIL_UF_CENTROIDS[primaryUf];
    }

    if (!resolvedPt) continue;

    const cities = Array.from(acc.cityMap.values())
      .sort((a, b) => b.count - a.count)
      .map((c) => ({ name: c.label, count: c.count }));

    const { lat, lng } = svgCoordToLatLng(resolvedPt[0], resolvedPt[1]);

    rawMarkers.push({
      key: acc.key,
      kind: 'cm',
      cm: displayLabel,
      uf: primaryUf,
      personnelCount: acc.personnelCount,
      vacancyCount: acc.vacancyCount,
      totalSelectedCount,
      ativoCount: acc.ativoCount,
      atestadoCount: acc.atestadoCount,
      aContratarCount: acc.aContratarCount,
      reposicaoCount: acc.reposicaoCount,
      cities,
      x: resolvedPt[0],
      y: resolvedPt[1],
      lat,
      lng,
    });
  }

  // Spread identical coordinates gently so overlapping CMs stay clickable
  const coordBuckets = new Map<string, number>();
  return rawMarkers
    .sort((a, b) => b.totalSelectedCount - a.totalSelectedCount || a.cm.localeCompare(b.cm, 'pt-BR'))
    .map((m) => {
      const coordKey = `${m.x.toFixed(1)}|${m.y.toFixed(1)}`;
      const seen = coordBuckets.get(coordKey) || 0;
      coordBuckets.set(coordKey, seen + 1);
      if (seen === 0) return m;

      const angle = (seen * 2 * Math.PI) / 6;
      const offsetX = Math.cos(angle) * 6.5;
      const offsetY = Math.sin(angle) * 6.5;
      const nx = m.x + offsetX;
      const ny = m.y + offsetY;
      const { lat, lng } = svgCoordToLatLng(nx, ny);
      return { ...m, x: nx, y: ny, lat, lng };
    });
}

function buildEquipeFieldMarkers(
  equipes: EquipeRecord[],
  selectedUfSet: Set<string>,
  selectedStatuses: EquipeStatusCategory[]
): MappedCmMarker[] {
  interface FieldAccum {
    key: string;
    labelCounts: Map<string, number>;
    ufCounts: Map<string, number>;
    cmMap: Map<string, { label: string; count: number }>;
    personnelCount: number;
    vacancyCount: number;
    ativoCount: number;
    atestadoCount: number;
    aContratarCount: number;
    reposicaoCount: number;
    members: EquipeFieldPreviewMember[];
  }

  const statusSet = new Set(selectedStatuses);
  const groups = new Map<string, FieldAccum>();

  for (const row of equipes) {
    const uf = (row.uf || '').trim().toUpperCase();
    if (selectedUfSet.size > 0 && uf && !selectedUfSet.has(uf)) {
      continue;
    }

    const category = classifyEquipeStatus(row);
    if (category === 'INATIVO') continue;

    const cityRaw = (row.cidadeAtuacao || '').trim();
    const cmRaw = (row.cm || row.macroarea || '').trim();
    const baseName = cityRaw || cmRaw || uf;
    const baseNorm = normalizeGeoName(baseName);
    if (!baseNorm) continue;

    const key = `${uf || 'BR'}|${baseNorm}`;
    let acc = groups.get(key);
    if (!acc) {
      acc = {
        key,
        labelCounts: new Map(),
        ufCounts: new Map(),
        cmMap: new Map(),
        personnelCount: 0,
        vacancyCount: 0,
        ativoCount: 0,
        atestadoCount: 0,
        aContratarCount: 0,
        reposicaoCount: 0,
        members: [],
      };
      groups.set(key, acc);
    }

    acc.labelCounts.set(baseName, (acc.labelCounts.get(baseName) || 0) + 1);
    if (uf) {
      acc.ufCounts.set(uf, (acc.ufCounts.get(uf) || 0) + 1);
    }

    if (category === 'ATIVO') acc.ativoCount += 1;
    else if (category === 'ATESTADO') acc.atestadoCount += 1;
    else if (category === 'A_CONTRATAR') acc.aContratarCount += 1;
    else if (category === 'REPOSICAO') acc.reposicaoCount += 1;

    if (statusSet.has(category)) {
      if (category === 'A_CONTRATAR' || category === 'REPOSICAO') {
        acc.vacancyCount += 1;
      } else {
        acc.personnelCount += 1;
      }

      if (cmRaw) {
        const cmNorm = normalizeEquipeMatchKey(cmRaw);
        const existing = acc.cmMap.get(cmNorm) || { label: cmRaw, count: 0 };
        existing.count += 1;
        acc.cmMap.set(cmNorm, existing);
      }

      const rawName = (row.funcionario || row.tecnico || '').trim();
      const situacao = (row.situacao || '').trim();
      const displayName =
        rawName &&
        !normalizeEquipeMatchKey(rawName).includes('CONTRATAR') &&
        !normalizeEquipeMatchKey(rawName).includes('REPOSIC')
          ? rawName
          : situacao || rawName || 'Vaga em aberto';
      const funcao = (row.funcao || row.cargo || row.atividade || '').trim();
      const veiculo = [row.veiculoModelo, row.veiculoPlaca].filter(Boolean).join(' · ');

      acc.members.push({
        name: displayName,
        situacao: situacao || category,
        funcao,
        veiculo,
        category,
      });
    }
  }

  const categoryOrder: Record<EquipeStatusCategory, number> = {
    ATIVO: 0,
    ATESTADO: 1,
    REPOSICAO: 2,
    A_CONTRATAR: 3,
  };

  const rawMarkers: MappedCmMarker[] = [];

  for (const acc of groups.values()) {
    const totalSelectedCount = acc.personnelCount + acc.vacancyCount;
    if (totalSelectedCount === 0) continue;

    const displayLabel =
      Array.from(acc.labelCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || acc.key;
    const sortedUfs = Array.from(acc.ufCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([u]) => u);
    const primaryUf = sortedUfs[0] || '';
    const cms = Array.from(acc.cmMap.values())
      .sort((a, b) => b.count - a.count)
      .map((c) => c.label);

    let resolvedPt: [number, number] | null = null;
    const labelGeo = normalizeGeoName(displayLabel);
    const labelEq = normalizeEquipeMatchKey(displayLabel);

    for (const ufCode of sortedUfs.length > 0 ? sortedUfs : ['MT']) {
      resolvedPt =
        BRAZIL_CITY_COORDS[`${ufCode}|${labelGeo}`] ||
        BRAZIL_CITY_COORDS[`${ufCode}|${labelEq}`] ||
        null;
      if (resolvedPt) break;
    }

    if (!resolvedPt && cms.length > 0) {
      for (const cmLabel of cms) {
        for (const cand of extractCmCandidates(cmLabel)) {
          const ufPrefix = primaryUf || 'MT';
          const pt = BRAZIL_CITY_COORDS[`${ufPrefix}|${cand}`];
          if (pt) {
            resolvedPt = pt;
            break;
          }
        }
        if (resolvedPt) break;
      }
    }

    if (!resolvedPt && primaryUf && BRAZIL_UF_CENTROIDS[primaryUf]) {
      resolvedPt = BRAZIL_UF_CENTROIDS[primaryUf];
    }

    if (!resolvedPt) continue;

    const { lat, lng } = svgCoordToLatLng(resolvedPt[0], resolvedPt[1]);
    const sortedMembers = [...acc.members].sort(
      (a, b) => categoryOrder[a.category] - categoryOrder[b.category] || a.name.localeCompare(b.name, 'pt-BR')
    );

    rawMarkers.push({
      key: acc.key,
      kind: 'field',
      cm: displayLabel,
      uf: primaryUf,
      personnelCount: acc.personnelCount,
      vacancyCount: acc.vacancyCount,
      totalSelectedCount,
      ativoCount: acc.ativoCount,
      atestadoCount: acc.atestadoCount,
      aContratarCount: acc.aContratarCount,
      reposicaoCount: acc.reposicaoCount,
      cities: [{ name: displayLabel, count: totalSelectedCount }],
      cms,
      teamPreview: sortedMembers,
      x: resolvedPt[0],
      y: resolvedPt[1],
      lat,
      lng,
    });
  }

  return rawMarkers.sort(
    (a, b) => b.totalSelectedCount - a.totalSelectedCount || a.cm.localeCompare(b.cm, 'pt-BR')
  );
}

function interpolateHeatColor(ratio: number): string {
  const rClamped = Math.max(0, Math.min(1, ratio));
  if (rClamped <= 0.5) {
    const t = rClamped * 2;
    const r = Math.round(20 + (234 - 20) * t);
    const g = Math.round(184 + (179 - 184) * t);
    const b = Math.round(166 + (8 - 166) * t);
    return `rgb(${r}, ${g}, ${b})`;
  }
  const t = (rClamped - 0.5) * 2;
  const r = Math.round(234 + (224 - 234) * t);
  const g = Math.round(179 + (82 - 179) * t);
  const b = Math.round(8 + (82 - 8) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

function AdvancedBubbleMarker({
  city,
  diameter,
  color,
  isSelected,
  isHovered,
  dimmed,
  zIndex,
  onHover,
  onSelect,
}: {
  city: MappedGeoCity;
  diameter: number;
  color: string;
  isSelected: boolean;
  isHovered: boolean;
  dimmed: boolean;
  zIndex: number;
  onHover: (key: string | null) => void;
  onSelect: (city: MappedGeoCity, marker: google.maps.marker.AdvancedMarkerElement) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <AdvancedMarker
      ref={markerRef}
      position={{ lat: city.lat, lng: city.lng }}
      zIndex={zIndex}
      title={`${city.localidade} (${city.uf}): ${city.count.toLocaleString('pt-BR')} falhas`}
      onClick={() => {
        if (marker) {
          onSelect(city, marker);
        }
      }}
      onMouseEnter={() => onHover(city.key)}
      onMouseLeave={() => onHover(null)}
    >
      <div
        className="flex cursor-pointer items-center justify-center rounded-full transition-transform duration-150"
        style={{
          width: `${diameter}px`,
          height: `${diameter}px`,
          backgroundColor: color,
          opacity: dimmed ? 0.42 : 0.9,
          border: isSelected ? '2.5px solid #0f172a' : '1.5px solid rgba(255,255,255,0.95)',
          boxShadow: isSelected
            ? '0 0 0 3px rgba(20, 184, 166, 0.55), 0 4px 10px rgba(15, 23, 42, 0.35)'
            : isHovered
              ? '0 4px 10px rgba(15, 23, 42, 0.35)'
              : '0 1px 4px rgba(15, 23, 42, 0.25)',
          transform: `translate(-50%, -50%) scale(${isHovered || isSelected ? 1.18 : 1})`,
        }}
      >
        {(diameter >= 22 || isSelected) && (
          <span className="pointer-events-none select-none font-mono text-[9px] font-bold leading-none text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.65)]">
            {city.count >= 1000 ? `${(city.count / 1000).toFixed(1)}k` : city.count}
          </span>
        )}
      </div>
    </AdvancedMarker>
  );
}

function AdvancedCmMarker({
  cmItem,
  isSelected,
  isHovered,
  dimmed,
  zIndex,
  onHover,
  onSelect,
}: {
  cmItem: MappedCmMarker;
  isSelected: boolean;
  isHovered: boolean;
  dimmed: boolean;
  zIndex: number;
  onHover: (key: string | null) => void;
  onSelect: (cmItem: MappedCmMarker, marker: google.maps.marker.AdvancedMarkerElement) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const hasPersonnel = cmItem.personnelCount > 0;
  const hasVacancies = cmItem.vacancyCount > 0;
  const primaryTipColor = isSelected
    ? '#fbbf24'
    : hasPersonnel
      ? '#1d4ed8'
      : '#7c3aed';

  return (
    <AdvancedMarker
      ref={markerRef}
      position={{ lat: cmItem.lat, lng: cmItem.lng }}
      zIndex={zIndex}
      title={`${cmItem.cm}${cmItem.uf ? ` (${cmItem.uf})` : ''}: ${cmItem.personnelCount} técnicos · ${cmItem.vacancyCount} vagas`}
      onClick={() => {
        if (marker) {
          onSelect(cmItem, marker);
        }
      }}
      onMouseEnter={() => onHover(cmItem.key)}
      onMouseLeave={() => onHover(null)}
    >
      <div
        className="relative flex cursor-pointer flex-col items-center transition-transform duration-150"
        style={{
          opacity: dimmed ? 0.52 : 1,
          transform: `translate(-50%, -100%) scale(${isHovered || isSelected ? 1.14 : 1})`,
        }}
      >
        <div
          className="flex items-stretch overflow-hidden rounded-md text-white"
          style={{
            border: isSelected ? '2px solid #fbbf24' : '1.5px solid #ffffff',
            boxShadow: isSelected
              ? '0 0 0 3px rgba(37, 99, 235, 0.35), 0 4px 10px rgba(15, 23, 42, 0.4)'
              : '0 2px 6px rgba(15, 23, 42, 0.35)',
          }}
        >
          {hasPersonnel && (
            <div
              className="flex items-center gap-1 px-1.5 py-0.5"
              style={{
                backgroundColor: isSelected ? '#1e3a8a' : '#1d4ed8',
              }}
            >
              <Users className="h-3 w-3 shrink-0 text-blue-100" />
              <span className="font-mono text-[10px] font-bold leading-none tabular-nums">
                {cmItem.personnelCount}
              </span>
            </div>
          )}
          {hasVacancies && (
            <div
              className="flex items-center gap-0.5 px-1.5 py-0.5"
              style={{
                backgroundColor: isSelected ? '#5b21b6' : '#7c3aed',
                borderLeft: hasPersonnel ? '1px solid rgba(255,255,255,0.65)' : undefined,
              }}
            >
              <UserPlus className="h-2.5 w-2.5 shrink-0 text-violet-100" />
              <span className="font-mono text-[10px] font-bold leading-none tabular-nums">
                {cmItem.vacancyCount}
              </span>
            </div>
          )}
        </div>
        <div
          style={{
            width: 0,
            height: 0,
            borderLeft: '4px solid transparent',
            borderRight: '4px solid transparent',
            borderTop: `5px solid ${primaryTipColor}`,
          }}
        />
      </div>
    </AdvancedMarker>
  );
}

function MapViewportController({
  focusMode,
  focusVersion,
  matched,
  cmMarkers,
  onBoundsChange,
}: {
  focusMode: 'br' | 'active';
  focusVersion: number;
  matched: MappedGeoCity[];
  cmMarkers: MappedCmMarker[];
  onBoundsChange: (bounds: { north: number; south: number; east: number; west: number } | null) => void;
}) {
  const map = useMap();
  const coreLib = useMapsLibrary('core');
  const lastTriggerRef = useRef<{ mode: 'br' | 'active'; version: number } | null>(null);

  useEffect(() => {
    if (!map) return;

    const handleIdle = () => {
      const b = map.getBounds();
      if (!b) return;
      const ne = b.getNorthEast();
      const sw = b.getSouthWest();
      onBoundsChange({
        north: ne.lat(),
        south: sw.lat(),
        east: ne.lng(),
        west: sw.lng(),
      });
    };

    const listener = map.addListener('idle', handleIdle);
    handleIdle();
    return () => listener.remove();
  }, [map, onBoundsChange]);

  useEffect(() => {
    if (!map) return;
    const prev = lastTriggerRef.current;
    if (prev && prev.mode === focusMode && prev.version === focusVersion && focusMode === 'br') {
      return;
    }
    lastTriggerRef.current = { mode: focusMode, version: focusVersion };

    const allPoints = [
      ...matched.map((m) => ({ lat: m.lat, lng: m.lng })),
      ...cmMarkers.map((c) => ({ lat: c.lat, lng: c.lng })),
    ];

    if (focusMode === 'br' || allPoints.length === 0) {
      map.setCenter(BRAZIL_CENTER);
      map.setZoom(BRAZIL_DEFAULT_ZOOM);
      return;
    }

    if (allPoints.length === 1) {
      map.setCenter(allPoints[0]);
      map.setZoom(8);
      return;
    }

    if (coreLib?.LatLngBounds) {
      const bounds = new coreLib.LatLngBounds();
      for (const pt of allPoints) {
        bounds.extend(pt);
      }
      map.fitBounds(bounds, 40);
    }
  }, [map, coreLib, focusMode, focusVersion, matched, cmMarkers]);

  return null;
}

type ActiveInfoState =
  | {
      kind: 'city';
      city: MappedGeoCity;
      marker: google.maps.marker.AdvancedMarkerElement;
    }
  | {
      kind: 'cm';
      cmItem: MappedCmMarker;
      marker: google.maps.marker.AdvancedMarkerElement;
    };

function InteractiveGoogleMapInner({
  matched,
  cmMarkers,
  maxBubble,
  focusMode,
  focusVersion,
  isFullscreen,
  selectedUfSet,
  selectedLocNormSet,
  selectedCmNormSet,
  onSelectUf,
  onSelectLocalidade,
  onSelectCm,
  fallbackNode,
}: {
  matched: MappedGeoCity[];
  cmMarkers: MappedCmMarker[];
  maxBubble: number;
  focusMode: 'br' | 'active';
  focusVersion: number;
  isFullscreen: boolean;
  selectedUfSet: Set<string>;
  selectedLocNormSet: Set<string>;
  selectedCmNormSet: Set<string>;
  onSelectUf: (uf: string) => void;
  onSelectLocalidade: (localidade: string) => void;
  onSelectCm?: (cm: string) => void;
  fallbackNode: React.ReactNode;
}) {
  const status = useApiLoadingStatus();
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [hoveredCmKey, setHoveredCmKey] = useState<string | null>(null);
  const [viewportBounds, setViewportBounds] = useState<{
    north: number;
    south: number;
    east: number;
    west: number;
  } | null>(null);
  const [activeInfo, setActiveInfo] = useState<ActiveInfoState | null>(null);

  const visibleCities = useMemo(() => {
    const inBounds = viewportBounds
      ? matched.filter((c) => {
          if (selectedLocNormSet.has(normalizeGeoName(c.localidade))) return true;
          const latPad = Math.max(0.5, (viewportBounds.north - viewportBounds.south) * 0.12);
          const lngPad = Math.max(0.5, (viewportBounds.east - viewportBounds.west) * 0.12);
          return (
            c.lat <= viewportBounds.north + latPad &&
            c.lat >= viewportBounds.south - latPad &&
            c.lng <= viewportBounds.east + lngPad &&
            c.lng >= viewportBounds.west - lngPad
          );
        })
      : matched;

    if (inBounds.length <= MAX_VISIBLE_MARKERS) {
      return [...inBounds].sort((a, b) => a.count - b.count);
    }

    const selectedOnes: MappedGeoCity[] = [];
    const others: MappedGeoCity[] = [];
    for (const c of inBounds) {
      if (selectedLocNormSet.has(normalizeGeoName(c.localidade))) {
        selectedOnes.push(c);
      } else {
        others.push(c);
      }
    }
    others.sort((a, b) => b.count - a.count);
    const sliced = others.slice(0, Math.max(0, MAX_VISIBLE_MARKERS - selectedOnes.length));
    return [...sliced, ...selectedOnes].sort((a, b) => a.count - b.count);
  }, [matched, viewportBounds, selectedLocNormSet]);

  const handleMarkerSelect = useCallback(
    (city: MappedGeoCity, marker: google.maps.marker.AdvancedMarkerElement) => {
      setActiveInfo({ kind: 'city', city, marker });
      onSelectLocalidade(city.localidade);
    },
    [onSelectLocalidade]
  );

  const handleCmMarkerSelect = useCallback(
    (cmItem: MappedCmMarker, marker: google.maps.marker.AdvancedMarkerElement) => {
      setActiveInfo({ kind: 'cm', cmItem, marker });
    },
    []
  );

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return <>{fallbackNode}</>;
  }

  const hasLocSelection = selectedLocNormSet.size > 0;
  const hasCmSelection = selectedCmNormSet.size > 0;

  return (
    <div
      className={`relative w-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 ${
        isFullscreen ? 'h-full min-h-[420px]' : 'h-[360px]'
      }`}
    >
      <GoogleMap
        defaultCenter={BRAZIL_CENTER}
        defaultZoom={BRAZIL_DEFAULT_ZOOM}
        mapId="DEMO_MAP_ID"
        gestureHandling="greedy"
        mapTypeControl={true}
        zoomControl={true}
        fullscreenControl={false}
        scaleControl={true}
        streetViewControl={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: isFullscreen ? '100%' : '360px' }}
      >
        <MapViewportController
          focusMode={focusMode}
          focusVersion={focusVersion}
          matched={matched}
          cmMarkers={cmMarkers}
          onBoundsChange={setViewportBounds}
        />

        {visibleCities.map((city, idx) => {
          const ratio = maxBubble > 1 ? city.count / maxBubble : 0.6;
          const diameter = Math.round(12 + Math.sqrt(ratio) * 22);
          const color = interpolateHeatColor(ratio);
          const isSelected = selectedLocNormSet.has(normalizeGeoName(city.localidade));
          const isHovered = hoveredKey === city.key;
          const zIndex = isSelected
            ? Z_INDEX_SELECTED + idx
            : isHovered
              ? Z_INDEX_HOVER
              : idx + 1;

          return (
            <AdvancedBubbleMarker
              key={city.key}
              city={city}
              diameter={isSelected ? diameter + 4 : diameter}
              color={color}
              isSelected={isSelected}
              isHovered={isHovered}
              dimmed={hasLocSelection && !isSelected}
              zIndex={zIndex}
              onHover={setHoveredKey}
              onSelect={handleMarkerSelect}
            />
          );
        })}

        {cmMarkers.map((cmItem, idx) => {
          const isFieldMarker = cmItem.kind === 'field';
          const isSelected = isFieldMarker
            ? selectedLocNormSet.has(normalizeGeoName(cmItem.cm)) ||
              (cmItem.cms?.some((c) => selectedCmNormSet.has(normalizeEquipeMatchKey(c))) ?? false)
            : selectedCmNormSet.has(cmItem.key);
          const hasSelectionFilter = isFieldMarker
            ? hasLocSelection || hasCmSelection
            : hasCmSelection;
          const isHovered = hoveredCmKey === cmItem.key;
          const zIndex = isSelected
            ? Z_INDEX_CM + 200 + idx
            : isHovered
              ? Z_INDEX_CM + 100
              : Z_INDEX_CM + idx;

          return (
            <AdvancedCmMarker
              key={`cm_${cmItem.key}`}
              cmItem={cmItem}
              isSelected={isSelected}
              isHovered={isHovered}
              dimmed={hasSelectionFilter && !isSelected}
              zIndex={zIndex}
              onHover={setHoveredCmKey}
              onSelect={handleCmMarkerSelect}
            />
          );
        })}

        {activeInfo && (
          <InfoWindow
            anchor={activeInfo.marker}
            maxWidth={300}
            onCloseClick={() => setActiveInfo(null)}
          >
            {activeInfo.kind === 'city' ? (
              <div className="p-1 text-slate-900">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <MapPin className="h-3.5 w-3.5 text-teal-600" />
                  <span>
                    {activeInfo.city.localidade} ({activeInfo.city.uf})
                  </span>
                </div>
                <p className="mt-1 font-mono text-xs font-bold text-slate-800">
                  {activeInfo.city.count.toLocaleString('pt-BR')}{' '}
                  {activeInfo.city.count === 1 ? 'falha registrada' : 'falhas registradas'}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectLocalidade(activeInfo.city.localidade)}
                    className="rounded bg-teal-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-teal-700"
                  >
                    {selectedLocNormSet.has(normalizeGeoName(activeInfo.city.localidade))
                      ? 'Remover município'
                      : 'Filtrar município'}
                  </button>
                  {activeInfo.city.uf && (
                    <button
                      type="button"
                      onClick={() => onSelectUf(activeInfo.city.uf)}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {selectedUfSet.has(activeInfo.city.uf)
                        ? `Remover UF ${activeInfo.city.uf}`
                        : `Filtrar UF ${activeInfo.city.uf}`}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-1 text-slate-900">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  {activeInfo.cmItem.kind === 'field' ? (
                    <MapPin className="h-3.5 w-3.5 text-blue-700" />
                  ) : (
                    <Building2 className="h-3.5 w-3.5 text-blue-700" />
                  )}
                  <span>
                    {activeInfo.cmItem.kind === 'field'
                      ? `${activeInfo.cmItem.cm}${activeInfo.cmItem.uf ? ` (${activeInfo.cmItem.uf})` : ''}`
                      : `CM ${activeInfo.cmItem.cm}${activeInfo.cmItem.uf ? ` (${activeInfo.cmItem.uf})` : ''}`}
                  </span>
                </div>
                {activeInfo.cmItem.cms && activeInfo.cmItem.cms.length > 0 && (
                  <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                    CM: {activeInfo.cmItem.cms.join(', ')}
                  </p>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded bg-blue-700 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                    <Users className="h-3 w-3" />
                    {activeInfo.cmItem.personnelCount.toLocaleString('pt-BR')} ativos/afast.
                  </span>
                  {activeInfo.cmItem.vacancyCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded bg-violet-700 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                      <UserPlus className="h-3 w-3" />
                      {activeInfo.cmItem.vacancyCount.toLocaleString('pt-BR')} vagas
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  {activeInfo.cmItem.ativoCount} ativos · {activeInfo.cmItem.atestadoCount} atestado ·{' '}
                  {activeInfo.cmItem.aContratarCount} a contratar ·{' '}
                  {activeInfo.cmItem.reposicaoCount} reposição
                </p>
                {activeInfo.cmItem.kind === 'field' &&
                  activeInfo.cmItem.teamPreview &&
                  activeInfo.cmItem.teamPreview.length > 0 && (
                    <div className="mt-2 max-h-36 space-y-1 overflow-y-auto border-t border-slate-200 pt-1.5">
                      {activeInfo.cmItem.teamPreview.slice(0, 12).map((member, mIdx) => {
                        const isVac =
                          member.category === 'A_CONTRATAR' ||
                          member.category === 'REPOSICAO';
                        return (
                          <div
                            key={`${member.name}_${mIdx}`}
                            className="flex items-start justify-between gap-2 text-[11px] leading-tight"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-800">
                                {member.name}
                              </div>
                              {(member.funcao || member.veiculo) && (
                                <div className="truncate text-[10px] text-slate-500">
                                  {[member.funcao, member.veiculo].filter(Boolean).join(' · ')}
                                </div>
                              )}
                            </div>
                            <span
                              className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${
                                isVac
                                  ? 'bg-violet-100 text-violet-800'
                                  : 'bg-blue-100 text-blue-800'
                              }`}
                            >
                              {member.situacao}
                            </span>
                          </div>
                        );
                      })}
                      {activeInfo.cmItem.teamPreview.length > 12 && (
                        <p className="text-[10px] text-slate-400">
                          +{activeInfo.cmItem.teamPreview.length - 12} na listagem abaixo
                        </p>
                      )}
                    </div>
                  )}
                {activeInfo.cmItem.kind !== 'field' && activeInfo.cmItem.cities.length > 0 && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Cidades:{' '}
                    {activeInfo.cmItem.cities
                      .slice(0, 3)
                      .map((c) => `${c.name} (${c.count})`)
                      .join(', ')}
                    {activeInfo.cmItem.cities.length > 3
                      ? ` +${activeInfo.cmItem.cities.length - 3}`
                      : ''}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {activeInfo.cmItem.kind === 'field' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onSelectLocalidade(activeInfo.cmItem.cm)}
                        className="rounded bg-blue-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-blue-800"
                      >
                        {selectedLocNormSet.has(normalizeGeoName(activeInfo.cmItem.cm))
                          ? 'Remover cidade'
                          : 'Filtrar cidade'}
                      </button>
                      {activeInfo.cmItem.uf && (
                        <button
                          type="button"
                          onClick={() => onSelectUf(activeInfo.cmItem.uf)}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {selectedUfSet.has(activeInfo.cmItem.uf)
                            ? `Remover UF ${activeInfo.cmItem.uf}`
                            : `Filtrar UF ${activeInfo.cmItem.uf}`}
                        </button>
                      )}
                    </>
                  ) : (
                    onSelectCm && (
                      <button
                        type="button"
                        onClick={() => onSelectCm(activeInfo.cmItem.cm)}
                        className="rounded bg-blue-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-blue-800"
                      >
                        {selectedCmNormSet.has(activeInfo.cmItem.key)
                          ? 'Remover filtro CM'
                          : 'Filtrar CM'}
                      </button>
                    )
                  )}
                </div>
              </div>
            )}
          </InfoWindow>
        )}
      </GoogleMap>

      {matched.length > MAX_VISIBLE_MARKERS && (
        <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-white/90 px-2 py-1 text-[10px] font-medium text-slate-600 shadow-sm backdrop-blur dark:bg-slate-900/90 dark:text-slate-300">
          Exibindo top {visibleCities.length} municípios na tela · aproxime o zoom para ver todos
        </div>
      )}
    </div>
  );
}

const MIN_SVG_ZOOM = 1;
const MAX_SVG_ZOOM = 16;

function clampCameraState(
  next: { zoom: number; cx: number; cy: number },
  baseBox: { x: number; y: number; w: number; h: number }
): { zoom: number; cx: number; cy: number } {
  const zoom = Math.min(MAX_SVG_ZOOM, Math.max(MIN_SVG_ZOOM, next.zoom));
  const defaultCx = baseBox.x + baseBox.w / 2;
  const defaultCy = baseBox.y + baseBox.h / 2;
  if (zoom <= 1.001) {
    return { zoom: 1, cx: defaultCx, cy: defaultCy };
  }

  const vw = baseBox.w / zoom;
  const vh = baseBox.h / zoom;
  const worldLeft = Math.min(0, baseBox.x);
  const worldRight = Math.max(500, baseBox.x + baseBox.w);
  const worldTop = Math.min(0, baseBox.y);
  const worldBottom = Math.max(480, baseBox.y + baseBox.h);

  const minCx = vw < worldRight - worldLeft ? worldLeft + vw * 0.25 : defaultCx - 40;
  const maxCx = vw < worldRight - worldLeft ? worldRight - vw * 0.25 : defaultCx + 40;
  const minCy = vh < worldBottom - worldTop ? worldTop + vh * 0.25 : defaultCy - 40;
  const maxCy = vh < worldBottom - worldTop ? worldBottom - vh * 0.25 : defaultCy + 40;

  return {
    zoom,
    cx: Math.min(maxCx, Math.max(minCx, next.cx)),
    cy: Math.min(maxCy, Math.max(minCy, next.cy)),
  };
}

function SvgFallbackMap({
  matched,
  cmMarkers,
  activeUfs,
  maxBubble,
  focusMode,
  focusVersion,
  isFullscreen,
  onToggleFullscreen,
  selectedUfSet,
  selectedLocNormSet,
  selectedCmNormSet,
  onSelectUf,
  onSelectLocalidade,
  onSelectCm,
}: {
  matched: MappedGeoCity[];
  cmMarkers: MappedCmMarker[];
  activeUfs: Set<string>;
  maxBubble: number;
  focusMode: 'br' | 'active';
  focusVersion: number;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  selectedUfSet: Set<string>;
  selectedLocNormSet: Set<string>;
  selectedCmNormSet: Set<string>;
  onSelectUf: (uf: string) => void;
  onSelectLocalidade: (localidade: string) => void;
  onSelectCm?: (cm: string) => void;
}) {
  const [hoveredBubble, setHoveredBubble] = useState<{
    uf: string;
    localidade: string;
    count: number;
  } | null>(null);
  const [hoveredCm, setHoveredCm] = useState<MappedCmMarker | null>(null);
  const [pinnedCm, setPinnedCm] = useState<MappedCmMarker | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const wasDraggedRef = useRef(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startCx: number;
    startCy: number;
    startZoom: number;
    moved: boolean;
  } | null>(null);

  const baseBox = useMemo(() => {
    const pts = [
      ...matched.map((m) => ({ x: m.x, y: m.y })),
      ...cmMarkers.map((c) => ({ x: c.x, y: c.y })),
    ];
    if (focusMode === 'br' || pts.length === 0) {
      return { x: 0, y: 0, w: 500, h: 480 };
    }
    let minX = 500;
    let maxX = 0;
    let minY = 480;
    let maxY = 0;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const pad = 42;
    const vx = Math.max(0, minX - pad);
    const vy = Math.max(0, minY - pad);
    const vw = Math.min(500 - vx, Math.max(140, maxX - minX + pad * 2));
    const vh = Math.min(480 - vy, Math.max(140, maxY - minY + pad * 2));
    return { x: vx, y: vy, w: vw, h: vh };
  }, [focusMode, matched, cmMarkers]);

  const [camera, setCamera] = useState(() => ({
    zoom: 1,
    cx: baseBox.x + baseBox.w / 2,
    cy: baseBox.y + baseBox.h / 2,
  }));
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  useEffect(() => {
    setCamera({
      zoom: 1,
      cx: baseBox.x + baseBox.w / 2,
      cy: baseBox.y + baseBox.h / 2,
    });
  }, [focusMode, focusVersion, baseBox.x, baseBox.y, baseBox.w, baseBox.h]);

  const currentBox = useMemo(() => {
    const vw = baseBox.w / camera.zoom;
    const vh = baseBox.h / camera.zoom;
    return {
      x: camera.cx - vw / 2,
      y: camera.cy - vh / 2,
      w: vw,
      h: vh,
    };
  }, [baseBox.w, baseBox.h, camera]);

  const viewBox = `${currentBox.x.toFixed(2)} ${currentBox.y.toFixed(2)} ${currentBox.w.toFixed(2)} ${currentBox.h.toFixed(2)}`;

  const clientToSvgPoint = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const svg = svgRef.current;
      if (!svg) return null;
      const ctm = svg.getScreenCTM();
      if (ctm) {
        const pt = svg.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const transformed = pt.matrixTransform(ctm.inverse());
        return { x: transformed.x, y: transformed.y };
      }
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const cam = cameraRef.current;
      const vw = baseBox.w / cam.zoom;
      const vh = baseBox.h / cam.zoom;
      const vx = cam.cx - vw / 2;
      const vy = cam.cy - vh / 2;
      const scale = Math.min(rect.width / vw, rect.height / vh);
      const renderedW = vw * scale;
      const renderedH = vh * scale;
      const offsetX = rect.left + (rect.width - renderedW) / 2;
      const offsetY = rect.top + (rect.height - renderedH) / 2;
      return {
        x: vx + (clientX - offsetX) / scale,
        y: vy + (clientY - offsetY) / scale,
      };
    },
    [baseBox.w, baseBox.h]
  );

  const zoomAtPoint = useCallback(
    (nextZoomRaw: number, anchor?: { x: number; y: number } | null) => {
      setCamera((prev) => {
        const nextZoom = Math.min(MAX_SVG_ZOOM, Math.max(MIN_SVG_ZOOM, nextZoomRaw));
        if (Math.abs(nextZoom - prev.zoom) < 0.001 && nextZoom > 1) return prev;
        if (nextZoom <= 1.001) {
          return {
            zoom: 1,
            cx: baseBox.x + baseBox.w / 2,
            cy: baseBox.y + baseBox.h / 2,
          };
        }
        const ratio = prev.zoom / nextZoom;
        const ax = anchor ? anchor.x : prev.cx;
        const ay = anchor ? anchor.y : prev.cy;
        return clampCameraState(
          {
            zoom: nextZoom,
            cx: ax - (ax - prev.cx) * ratio,
            cy: ay - (ay - prev.cy) * ratio,
          },
          baseBox
        );
      });
    },
    [baseBox]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const anchor = clientToSvgPoint(e.clientX, e.clientY);
      const factor = Math.min(1.6, Math.max(0.6, Math.exp(-e.deltaY * 0.0022)));
      zoomAtPoint(cameraRef.current.zoom * factor, anchor);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [clientToSvgPoint, zoomAtPoint]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    wasDraggedRef.current = false;
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCx: cameraRef.current.cx,
      startCy: cameraRef.current.cy,
      startZoom: cameraRef.current.zoom,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    const svg = svgRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !svg) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;

    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      wasDraggedRef.current = true;
      setIsDragging(true);
      try {
        svg.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer capture is unavailable
      }
    }

    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const vw = baseBox.w / drag.startZoom;
    const vh = baseBox.h / drag.startZoom;
    const svgPerPx = Math.max(vw / rect.width, vh / rect.height);

    setCamera(
      clampCameraState(
        {
          zoom: drag.startZoom,
          cx: drag.startCx - dx * svgPerPx,
          cy: drag.startCy - dy * svgPerPx,
        },
        baseBox
      )
    );
  };

  const endPointerDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const svg = svgRef.current;
    if (svg && drag.moved) {
      try {
        if (svg.hasPointerCapture(e.pointerId)) {
          svg.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
    dragStateRef.current = null;
    setIsDragging(false);
    if (drag.moved) {
      requestAnimationFrame(() => {
        wasDraggedRef.current = false;
      });
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const targetTag = (e.target as Element | null)?.tagName?.toLowerCase();
    if (targetTag === 'circle' || targetTag === 'rect' || targetTag === 'polygon') {
      return;
    }
    const anchor = clientToSvgPoint(e.clientX, e.clientY);
    zoomAtPoint(cameraRef.current.zoom * 1.8, anchor);
  };

  const handleResetZoom = () => {
    setCamera({
      zoom: 1,
      cx: baseBox.x + baseBox.w / 2,
      cy: baseBox.y + baseBox.h / 2,
    });
  };

  const effectiveZoom = (500 / baseBox.w) * camera.zoom;
  const markerInvScale = 1 / Math.pow(effectiveZoom, 0.72);
  const cmScale = 1 / Math.pow(effectiveZoom, 0.75);
  const stateStrokeWidth = 0.9 / Math.pow(effectiveZoom, 0.6);
  const ufFontSize = 9 / Math.pow(effectiveZoom, 0.65);

  const isZoomedOrPanned =
    camera.zoom > 1.02 ||
    Math.abs(camera.cx - (baseBox.x + baseBox.w / 2)) > 0.5 ||
    Math.abs(camera.cy - (baseBox.y + baseBox.h / 2)) > 0.5;

  const displayedCm = pinnedCm || hoveredCm;

  return (
    <div
      ref={containerRef}
      className={`relative flex w-full items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-950/50 ${
        isFullscreen ? 'h-full min-h-[420px]' : 'h-[360px]'
      }`}
    >
      {/* Top-left fullscreen quick toggle */}
      <button
        type="button"
        onClick={onToggleFullscreen}
        title={isFullscreen ? 'Retornar para o padrão' : 'Abrir mapa em tela inteira'}
        aria-label={isFullscreen ? 'Retornar para o padrão' : 'Abrir mapa em tela inteira'}
        className="absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-sm backdrop-blur transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-white"
      >
        {isFullscreen ? (
          <>
            <Minimize2 className="h-3.5 w-3.5" />
            <span>Padrão</span>
          </>
        ) : (
          <>
            <Maximize2 className="h-3.5 w-3.5" />
            <span>Tela inteira</span>
          </>
        )}
      </button>
      <svg
        ref={svgRef}
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        style={{ touchAction: 'none' }}
        className={`h-full w-full select-none ${
          isDragging ? 'cursor-grabbing' : camera.zoom > 1.01 ? 'cursor-grab' : 'cursor-default'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endPointerDrag}
        onPointerCancel={endPointerDrag}
        onDoubleClick={handleDoubleClick}
        onMouseLeave={() => {
          setHoveredBubble(null);
          setHoveredCm(null);
        }}
      >
        {BRAZIL_STATES.map((st) => {
          const hasActivity = activeUfs.has(st.uf);
          const isUfSelected = selectedUfSet.has(st.uf);
          return (
            <path
              key={st.uf}
              d={st.d}
              onClick={() => {
                if (wasDraggedRef.current) return;
                if (hasActivity) onSelectUf(st.uf);
              }}
              className={`transition-colors ${
                isUfSelected
                  ? 'cursor-pointer fill-teal-100/90 stroke-teal-500 dark:fill-teal-950/60 dark:stroke-teal-400'
                  : hasActivity
                    ? 'cursor-pointer fill-slate-100 stroke-slate-300 hover:fill-teal-50/70 dark:fill-slate-800/90 dark:stroke-slate-600 dark:hover:fill-slate-700'
                    : 'fill-slate-50 stroke-slate-200/80 dark:fill-slate-900 dark:stroke-slate-800'
              }`}
              strokeWidth={stateStrokeWidth}
            >
              <title>{`${st.name} (${st.uf})`}</title>
            </path>
          );
        })}

        {Array.from(activeUfs).map((uf) => {
          const c = BRAZIL_UF_CENTROIDS[uf];
          if (!c) return null;
          return (
            <text
              key={`lbl_${uf}`}
              x={c[0]}
              y={c[1]}
              textAnchor="middle"
              fontSize={ufFontSize}
              className="pointer-events-none fill-slate-400/70 font-semibold dark:fill-slate-500/70"
            >
              {uf}
            </text>
          );
        })}

        {matched.map((item) => {
          const ratio = maxBubble > 1 ? item.count / maxBubble : 0.6;
          const radius = (2.6 + Math.sqrt(ratio) * 8.5) * markerInvScale;
          const color = interpolateHeatColor(ratio);
          const isSelected = selectedLocNormSet.has(normalizeGeoName(item.localidade));

          return (
            <circle
              key={item.key}
              cx={item.x}
              cy={item.y}
              r={isSelected ? radius + 2 * markerInvScale : radius}
              fill={color}
              fillOpacity={0.84}
              stroke={isSelected ? '#0f172a' : '#ffffff'}
              strokeWidth={(isSelected ? 1.8 : 0.7) * markerInvScale}
              className="cursor-pointer transition-opacity hover:opacity-100"
              onMouseEnter={() => {
                setHoveredCm(null);
                setHoveredBubble({
                  uf: item.uf,
                  localidade: item.localidade,
                  count: item.count,
                });
              }}
              onClick={() => {
                if (wasDraggedRef.current) return;
                onSelectLocalidade(item.localidade);
              }}
            />
          );
        })}

        {cmMarkers.map((cmItem) => {
          const isFieldMarker = cmItem.kind === 'field';
          const isSelected = isFieldMarker
            ? selectedLocNormSet.has(normalizeGeoName(cmItem.cm)) ||
              (cmItem.cms?.some((c) => selectedCmNormSet.has(normalizeEquipeMatchKey(c))) ?? false)
            : selectedCmNormSet.has(cmItem.key);
          const hasSelectionFilter = isFieldMarker
            ? selectedLocNormSet.size > 0 || selectedCmNormSet.size > 0
            : selectedCmNormSet.size > 0;
          const hasPersonnel = cmItem.personnelCount > 0;
          const hasVacancies = cmItem.vacancyCount > 0;
          const pDigits = String(cmItem.personnelCount).length;
          const vDigits = String(cmItem.vacancyCount).length;
          const badgeH = 12;
          const persW = hasPersonnel ? Math.max(13, 7 + pDigits * 4.8) : 0;
          const vacW = hasVacancies ? Math.max(14, 9 + vDigits * 4.8) : 0;
          const totalW = persW + vacW;
          const tipColor = isSelected ? '#fbbf24' : hasPersonnel ? '#1d4ed8' : '#7c3aed';

          return (
            <g
              key={`svg_cm_${cmItem.key}`}
              transform={`translate(${cmItem.x}, ${cmItem.y}) scale(${cmScale})`}
              opacity={hasSelectionFilter && !isSelected ? 0.52 : 1}
              className="cursor-pointer"
              onMouseEnter={() => {
                setHoveredBubble(null);
                setHoveredCm(cmItem);
              }}
              onClick={() => {
                if (wasDraggedRef.current) return;
                setPinnedCm((prev) => (prev?.key === cmItem.key ? null : cmItem));
              }}
            >
              <title>
                {`${isFieldMarker ? '' : 'CM '}${cmItem.cm}${cmItem.uf ? ` (${cmItem.uf})` : ''}: ${cmItem.personnelCount} ativos/atestado · ${cmItem.vacancyCount} vagas`}
              </title>
              <polygon points="-3.5,-4.5 3.5,-4.5 0,0" fill={tipColor} />

              {hasPersonnel && (
                <>
                  <rect
                    x={-totalW / 2}
                    y={-4 - badgeH}
                    width={persW}
                    height={badgeH}
                    rx={hasVacancies ? 0 : 2.5}
                    fill={isSelected ? '#1e3a8a' : '#1d4ed8'}
                  />
                  <text
                    x={-totalW / 2 + persW / 2}
                    y={-4 - badgeH / 2 + 2.6}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="7.2"
                    fontWeight="700"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {cmItem.personnelCount}
                  </text>
                </>
              )}

              {hasVacancies && (
                <>
                  <rect
                    x={-totalW / 2 + persW}
                    y={-4 - badgeH}
                    width={vacW}
                    height={badgeH}
                    rx={hasPersonnel ? 0 : 2.5}
                    fill={isSelected ? '#5b21b6' : '#7c3aed'}
                  />
                  <text
                    x={-totalW / 2 + persW + vacW / 2}
                    y={-4 - badgeH / 2 + 2.6}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="7.0"
                    fontWeight="700"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {`+${cmItem.vacancyCount}`}
                  </text>
                </>
              )}

              {hasPersonnel && hasVacancies && (
                <line
                  x1={-totalW / 2 + persW}
                  y1={-4 - badgeH + 1}
                  x2={-totalW / 2 + persW}
                  y2={-5}
                  stroke="#ffffff"
                  strokeOpacity={0.75}
                  strokeWidth={0.7}
                />
              )}

              <rect
                x={-totalW / 2}
                y={-4 - badgeH}
                width={totalW}
                height={badgeH}
                rx={2.5}
                fill="none"
                stroke={isSelected ? '#fbbf24' : '#ffffff'}
                strokeWidth={isSelected ? 1.3 : 0.9}
              />
            </g>
          );
        })}
      </svg>

      {/* Hint badge */}
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 rounded-md border border-slate-200/80 bg-white/90 px-2 py-1 text-[10px] font-medium text-slate-500 shadow-xs backdrop-blur dark:border-slate-700/80 dark:bg-slate-900/90 dark:text-slate-400">
        {camera.zoom > 1.01
          ? 'Arraste para mover · Roda do mouse para zoom'
          : 'Roda do mouse ou +/− para zoom'}
      </div>

      {/* Floating Zoom Controls */}
      <div className="absolute right-2.5 bottom-2.5 z-10 flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white/95 p-1 shadow-sm backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
        <button
          type="button"
          onClick={() => zoomAtPoint(cameraRef.current.zoom / 1.5)}
          disabled={camera.zoom <= MIN_SVG_ZOOM + 0.01}
          title="Afastar zoom"
          aria-label="Afastar zoom"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span
          className="min-w-[40px] px-1 text-center font-mono text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-300"
          title="Nível de zoom atual"
        >
          {camera.zoom.toFixed(camera.zoom >= 10 ? 0 : 1)}x
        </span>
        <button
          type="button"
          onClick={() => zoomAtPoint(cameraRef.current.zoom * 1.5)}
          disabled={camera.zoom >= MAX_SVG_ZOOM - 0.01}
          title="Aproximar zoom"
          aria-label="Aproximar zoom"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        {isZoomedOrPanned && (
          <>
            <div className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />
            <button
              type="button"
              onClick={handleResetZoom}
              title="Resetar zoom (1x)"
              aria-label="Resetar zoom"
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              <span>1x</span>
            </button>
          </>
        )}
      </div>

      {displayedCm ? (
        <div className="absolute top-2 right-2 z-10 max-w-[260px] rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs shadow-md dark:border-blue-800 dark:bg-slate-950">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
              {displayedCm.kind === 'field' ? (
                <MapPin className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
              ) : (
                <Building2 className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-400" />
              )}
              <span>
                {displayedCm.kind === 'field'
                  ? `${displayedCm.cm}${displayedCm.uf ? ` (${displayedCm.uf})` : ''}`
                  : `CM ${displayedCm.cm}${displayedCm.uf ? ` (${displayedCm.uf})` : ''}`}
              </span>
            </div>
            {pinnedCm && (
              <button
                type="button"
                onClick={() => setPinnedCm(null)}
                className="text-[10px] font-medium text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                Fechar
              </button>
            )}
          </div>
          {displayedCm.cms && displayedCm.cms.length > 0 && (
            <div className="mt-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
              CM: {displayedCm.cms.join(', ')}
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded bg-blue-700 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
              <Users className="h-3 w-3" />
              {displayedCm.personnelCount.toLocaleString('pt-BR')} ativos
            </span>
            {displayedCm.vacancyCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-violet-700 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                <UserPlus className="h-3 w-3" />
                {displayedCm.vacancyCount.toLocaleString('pt-BR')} vagas
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {displayedCm.ativoCount} ativos · {displayedCm.atestadoCount} atestado ·{' '}
            {displayedCm.aContratarCount} a contratar · {displayedCm.reposicaoCount} reposição
          </div>
          {displayedCm.kind === 'field' &&
            displayedCm.teamPreview &&
            displayedCm.teamPreview.length > 0 && (
              <div className="mt-1.5 max-h-28 space-y-1 overflow-y-auto border-t border-slate-100 pt-1.5 dark:border-slate-800">
                {displayedCm.teamPreview.slice(0, 8).map((member, mIdx) => {
                  const isVac =
                    member.category === 'A_CONTRATAR' || member.category === 'REPOSICAO';
                  return (
                    <div
                      key={`${member.name}_${mIdx}`}
                      className="flex items-center justify-between gap-2 text-[10px]"
                    >
                      <span className="truncate text-slate-700 dark:text-slate-200">
                        {member.name}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${
                          isVac
                            ? 'bg-violet-100 text-violet-800 dark:bg-violet-950/70 dark:text-violet-300'
                            : 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300'
                        }`}
                      >
                        {member.situacao}
                      </span>
                    </div>
                  );
                })}
                {displayedCm.teamPreview.length > 8 && (
                  <div className="text-[10px] text-slate-400">
                    +{displayedCm.teamPreview.length - 8} na tabela
                  </div>
                )}
              </div>
            )}
          {pinnedCm && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {pinnedCm.kind === 'field' ? (
                <button
                  type="button"
                  onClick={() => onSelectLocalidade(pinnedCm.cm)}
                  className="rounded bg-blue-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-blue-800"
                >
                  {selectedLocNormSet.has(normalizeGeoName(pinnedCm.cm))
                    ? 'Remover cidade'
                    : 'Filtrar cidade'}
                </button>
              ) : (
                onSelectCm && (
                  <button
                    type="button"
                    onClick={() => onSelectCm(pinnedCm.cm)}
                    className="rounded bg-blue-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-blue-800"
                  >
                    {selectedCmNormSet.has(pinnedCm.key) ? 'Remover filtro CM' : 'Filtrar CM'}
                  </button>
                )
              )}
            </div>
          )}
        </div>
      ) : (
        hoveredBubble && (
          <div className="pointer-events-none absolute top-2 right-2 z-10 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs shadow-md dark:border-slate-700 dark:bg-slate-950">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {hoveredBubble.localidade} ({hoveredBubble.uf})
            </div>
            <div className="tabular-nums text-slate-600 dark:text-slate-300">
              {hoveredBubble.count.toLocaleString('pt-BR')} falhas
            </div>
          </div>
        )
      )}
    </div>
  );
}

export function BrazilGoogleMapCard({
  localities,
  equipes = [],
  mode = 'incidentes',
  defaultFocusMode = 'br',
  selectedUfs,
  selectedLocalidades,
  selectedCms = [],
  selectedEquipeStatuses,
  onChangeEquipeStatuses,
  onSelectUf,
  onSelectLocalidade,
  onSelectCm,
  onClearLocation,
}: {
  localities: GeoBubbleItem[];
  equipes?: EquipeRecord[];
  mode?: 'incidentes' | 'equipes';
  defaultFocusMode?: 'br' | 'active';
  selectedUfs: string[];
  selectedLocalidades: string[];
  selectedCms?: string[];
  selectedEquipeStatuses?: EquipeStatusCategory[];
  onChangeEquipeStatuses?: (next: EquipeStatusCategory[]) => void;
  onSelectUf: (uf: string) => void;
  onSelectLocalidade: (localidade: string) => void;
  onSelectCm?: (cm: string) => void;
  onClearLocation: () => void;
}) {
  const isEquipesMode = mode === 'equipes';
  const envApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
  const [apiKey, setApiKey] = useState(envApiKey);
  const [keyChecked, setKeyChecked] = useState(Boolean(envApiKey));
  const [focusMode, setFocusMode] = useState<'br' | 'active'>(defaultFocusMode);
  const [focusVersion, setFocusVersion] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [internalEquipeStatuses, setInternalEquipeStatuses] = useState<EquipeStatusCategory[]>(
    DEFAULT_EQUIPE_STATUS_FILTERS
  );

  const activeEquipeStatuses = selectedEquipeStatuses ?? internalEquipeStatuses;
  const handleEquipeStatusesChange = onChangeEquipeStatuses ?? setInternalEquipeStatuses;

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFullscreen]);

  useEffect(() => {
    if (envApiKey) {
      setApiKey(envApiKey);
      setKeyChecked(true);
      return;
    }
    let active = true;
    fetch('/api/maps-config')
      .then((r) => (r.ok ? r.json() : { apiKey: '' }))
      .then((data: { apiKey?: string }) => {
        if (!active) return;
        setApiKey((data.apiKey || '').trim());
        setKeyChecked(true);
      })
      .catch(() => {
        if (active) setKeyChecked(true);
      });
    return () => {
      active = false;
    };
  }, [envApiKey]);

  const selectedUfSet = useMemo(() => new Set(selectedUfs), [selectedUfs]);
  const selectedLocNormSet = useMemo(
    () => new Set(selectedLocalidades.map((l) => normalizeGeoName(l))),
    [selectedLocalidades]
  );
  const selectedCmNormSet = useMemo(
    () => new Set(selectedCms.map((c) => normalizeEquipeMatchKey(c))),
    [selectedCms]
  );

  const equipeStatusCounts = useMemo(() => {
    const counts = createEmptyEquipeStatusCounts();
    for (const row of equipes) {
      const uf = (row.uf || '').trim().toUpperCase();
      if (selectedUfSet.size > 0 && uf && !selectedUfSet.has(uf)) continue;
      const cat = classifyEquipeStatus(row);
      if (cat !== 'INATIVO') {
        counts[cat] += 1;
      }
    }
    return counts;
  }, [equipes, selectedUfSet]);

  const cmMarkers = useMemo(
    () =>
      isEquipesMode
        ? buildEquipeFieldMarkers(equipes, selectedUfSet, activeEquipeStatuses)
        : buildCmMarkers(equipes, selectedUfSet, activeEquipeStatuses),
    [isEquipesMode, equipes, selectedUfSet, activeEquipeStatuses]
  );

  const { matched, unmatchedCount, unmatchedCities, activeUfs, maxBubble } = useMemo(() => {
    const mapped: MappedGeoCity[] = [];
    let unCount = 0;
    let unCities = 0;
    const ufSet = new Set<string>();
    let maxVal = 1;

    for (const cm of cmMarkers) {
      if (cm.uf) ufSet.add(cm.uf.toUpperCase());
    }

    if (!isEquipesMode) {
      for (const loc of localities) {
        const lookupKey = `${loc.uf.toUpperCase()}|${normalizeGeoName(loc.localidade)}`;
        const pt = BRAZIL_CITY_COORDS[lookupKey];
        if (loc.uf) ufSet.add(loc.uf.toUpperCase());

        if (pt) {
          const { lat, lng } = svgCoordToLatLng(pt[0], pt[1]);
          mapped.push({ ...loc, x: pt[0], y: pt[1], lat, lng });
          if (loc.count > maxVal) maxVal = loc.count;
        } else {
          unCount += loc.count;
          unCities += 1;
        }
      }
    }

    mapped.sort((a, b) => a.count - b.count);
    return {
      matched: mapped,
      unmatchedCount: unCount,
      unmatchedCities: unCities,
      activeUfs: ufSet,
      maxBubble: maxVal,
    };
  }, [isEquipesMode, localities, cmMarkers]);

  const totalMatchedFailures = matched.reduce((acc, m) => acc + m.count, 0);
  const totalPlantTechnicians = cmMarkers.reduce((acc, m) => acc + m.personnelCount, 0);
  const totalVacancies = cmMarkers.reduce((acc, m) => acc + m.vacancyCount, 0);
  const totalFieldPositions = totalPlantTechnicians + totalVacancies;
  const distinctFieldCms = useMemo(() => {
    if (!isEquipesMode) return cmMarkers.length;
    const set = new Set<string>();
    for (const m of cmMarkers) {
      for (const cm of m.cms || []) {
        set.add(normalizeEquipeMatchKey(cm));
      }
    }
    return set.size;
  }, [isEquipesMode, cmMarkers]);

  const fallbackNode = (
    <SvgFallbackMap
      matched={matched}
      cmMarkers={cmMarkers}
      activeUfs={activeUfs}
      maxBubble={maxBubble}
      focusMode={focusMode}
      focusVersion={focusVersion}
      isFullscreen={isFullscreen}
      onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
      selectedUfSet={selectedUfSet}
      selectedLocNormSet={selectedLocNormSet}
      selectedCmNormSet={selectedCmNormSet}
      onSelectUf={onSelectUf}
      onSelectLocalidade={onSelectLocalidade}
      onSelectCm={onSelectCm}
    />
  );

  const cardNode = (
    <div
      className={`flex flex-col border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-slate-900 ${
        isFullscreen
          ? 'h-full w-full rounded-xl p-4 sm:p-5 shadow-2xl'
          : 'h-full rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
      }`}
    >
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
            {isEquipesMode ? 'Posições em campo · Equipes' : 'Concentração geográfica'}
          </p>
          <h3 className="mt-0.5 flex flex-wrap items-center gap-2 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            <span>
              {isEquipesMode
                ? 'Mapa geográfico das equipes'
                : 'Mapa de calor por localização'}
            </span>
            <span className="inline-flex items-center gap-1 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
              <Navigation className="h-3 w-3" />
              {apiKey ? 'Google Maps' : 'Mapa interativo'}
            </span>
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(selectedUfs.length > 0 || selectedLocalidades.length > 0) && (
            <button
              type="button"
              onClick={onClearLocation}
              className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-700 hover:bg-teal-100 dark:bg-teal-950/60 dark:text-teal-300"
            >
              Limpar local
            </button>
          )}
          <div className="inline-flex rounded-md border border-slate-200 p-0.5 text-[11px] dark:border-slate-700">
            <button
              type="button"
              onClick={() => {
                setFocusMode('br');
                setFocusVersion((v) => v + 1);
              }}
              className={`rounded px-2 py-0.5 font-medium transition-colors ${
                focusMode === 'br'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Brasil
            </button>
            <button
              type="button"
              onClick={() => {
                setFocusMode('active');
                setFocusVersion((v) => v + 1);
              }}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors ${
                focusMode === 'active'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <LocateFixed className="h-3 w-3" />
              Foco recorte
            </button>
          </div>
          <button
            type="button"
            onClick={() => setIsFullscreen((prev) => !prev)}
            title={isFullscreen ? 'Retornar para o padrão' : 'Abrir em tela inteira'}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              isFullscreen
                ? 'border-teal-500 bg-teal-600 text-white hover:bg-teal-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" />
                <span>Voltar ao padrão</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Tela inteira</span>
              </>
            )}
          </button>
        </div>
      </div>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        {isEquipesMode ? (
          <>
            <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-200">
              {totalFieldPositions.toLocaleString('pt-BR')}{' '}
              {totalFieldPositions === 1 ? 'posição em campo' : 'posições em campo'}
              <span className="mx-1.5 font-normal text-slate-300 dark:text-slate-600">·</span>
              <span className="font-normal text-slate-500 dark:text-slate-400">
                {cmMarkers.length.toLocaleString('pt-BR')}{' '}
                {cmMarkers.length === 1 ? 'cidade' : 'cidades'}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5 font-semibold tabular-nums">
              <span className="text-slate-600 dark:text-slate-300">
                {distinctFieldCms.toLocaleString('pt-BR')}{' '}
                {distinctFieldCms === 1 ? 'CM' : 'CMs'}
              </span>
              <span className="font-normal text-slate-300 dark:text-slate-600">·</span>
              <span className="font-mono text-blue-700 dark:text-blue-400">
                {totalPlantTechnicians.toLocaleString('pt-BR')} ativos
              </span>
              {totalVacancies > 0 && (
                <>
                  <span className="font-normal text-slate-300 dark:text-slate-600">·</span>
                  <span className="font-mono text-violet-700 dark:text-violet-400">
                    {totalVacancies.toLocaleString('pt-BR')} vagas
                  </span>
                </>
              )}
            </span>
          </>
        ) : (
          <>
            <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-200">
              {totalMatchedFailures.toLocaleString('pt-BR')} falhas localizadas
              <span className="mx-1.5 font-normal text-slate-300 dark:text-slate-600">·</span>
              <span className="font-normal text-slate-500 dark:text-slate-400">
                {matched.length.toLocaleString('pt-BR')} municípios
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5 font-semibold tabular-nums">
              <span className="text-blue-700 dark:text-blue-400">
                {cmMarkers.length.toLocaleString('pt-BR')}{' '}
                {cmMarkers.length === 1 ? 'CM' : 'CMs'}
              </span>
              <span className="font-normal text-slate-300 dark:text-slate-600">·</span>
              <span className="font-mono text-blue-700 dark:text-blue-400">
                {totalPlantTechnicians.toLocaleString('pt-BR')} ativos
              </span>
              {totalVacancies > 0 && (
                <>
                  <span className="font-normal text-slate-300 dark:text-slate-600">·</span>
                  <span className="font-mono text-violet-700 dark:text-violet-400">
                    {totalVacancies.toLocaleString('pt-BR')} vagas
                  </span>
                </>
              )}
            </span>
          </>
        )}
      </div>

      {equipes.length > 0 && (
        <div className="mb-2.5 rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/60">
          <EquipeStatusFilterBar
            compact
            selected={activeEquipeStatuses}
            onChange={handleEquipeStatusesChange}
            counts={equipeStatusCounts}
          />
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {!keyChecked ? (
          <div
            className={`flex w-full items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-400 ${
              isFullscreen ? 'h-full min-h-[420px]' : 'h-[360px]'
            }`}
          >
            Carregando mapa interativo...
          </div>
        ) : apiKey ? (
          <APIProvider apiKey={apiKey} language="pt-BR" region="BR" libraries={['marker']}>
            <InteractiveGoogleMapInner
              matched={matched}
              cmMarkers={cmMarkers}
              maxBubble={maxBubble}
              focusMode={focusMode}
              focusVersion={focusVersion}
              isFullscreen={isFullscreen}
              selectedUfSet={selectedUfSet}
              selectedLocNormSet={selectedLocNormSet}
              selectedCmNormSet={selectedCmNormSet}
              onSelectUf={onSelectUf}
              onSelectLocalidade={onSelectLocalidade}
              onSelectCm={onSelectCm}
              fallbackNode={fallbackNode}
            />
          </APIProvider>
        ) : (
          fallbackNode
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
        {!isEquipesMode ? (
          <div className="flex items-center gap-2">
            <span>Menor volume</span>
            <div
              className="h-2 w-24 rounded-full"
              style={{
                background: 'linear-gradient(90deg, #14b8a6 0%, #eab308 50%, #e05252 100%)',
              }}
            />
            <span>Maior volume</span>
          </div>
        ) : (
          <span className="text-slate-400 dark:text-slate-500">
            Marcadores agrupados por cidade de atuação
          </span>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-0.5 rounded border border-white bg-blue-700 px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-white shadow-xs dark:border-slate-800">
              <Users className="h-2.5 w-2.5" />
              <span>N</span>
            </span>
            <span>Ativos / Atestado</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-0.5 rounded border border-white bg-violet-700 px-1 py-0.5 font-mono text-[9px] font-bold leading-none text-white shadow-xs dark:border-slate-800">
              <UserPlus className="h-2.5 w-2.5" />
              <span>+V</span>
            </span>
            <span>Vagas (A contratar / Reposição)</span>
          </div>
        </div>
      </div>

      {!isEquipesMode && unmatchedCities > 0 && (
        <div className="mt-3 rounded-md border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
          {unmatchedCount.toLocaleString('pt-BR')} {unmatchedCount === 1 ? 'falha' : 'falhas'} em{' '}
          {unmatchedCities} {unmatchedCities === 1 ? 'localidade' : 'localidades'} sem
          correspondência exata de UF e município.
        </div>
      )}

      <div className="mt-2.5 space-y-0.5 text-[11px] text-slate-400 dark:text-slate-500">
        <p>
          {isEquipesMode
            ? 'Use a roda do mouse, os botões +/− ou arraste no mapa para navegar com zoom; clique em uma cidade para ver o efetivo em campo e filtrar.'
            : 'Use a roda do mouse, os botões +/− ou arraste no mapa para navegar com zoom; clique nos círculos ou no CM para filtrar.'}
        </p>
        <p>
          {isEquipesMode
            ? 'Referência: IBGE (UF + CIDADE ATUAÇÃO) · Base Estrutura VIVO MT'
            : 'Referência: IBGE (UF + LOCALIDADE_NOME) · Equipes (CM + técnicos)'}
          {apiKey ? ' · Google Maps Platform' : ''}
        </p>
      </div>
    </div>
  );

  if (isFullscreen && typeof document !== 'undefined') {
    return (
      <>
        <div className="flex h-full min-h-[460px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center dark:border-slate-700 dark:bg-slate-900/60">
          <Maximize2 className="h-6 w-6 text-teal-600 dark:text-teal-400" />
          <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            Mapa aberto em tela inteira
          </p>
          <button
            type="button"
            onClick={() => setIsFullscreen(false)}
            className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            Retornar para o padrão
          </button>
        </div>
        {createPortal(
          <div
            className="fixed inset-0 z-[80] flex flex-col bg-slate-950/75 p-2 backdrop-blur-xs sm:p-5"
            role="dialog"
            aria-modal="true"
            aria-label="Mapa geográfico em tela inteira"
          >
            {cardNode}
          </div>,
          document.body
        )}
      </>
    );
  }

  return cardNode;
}
