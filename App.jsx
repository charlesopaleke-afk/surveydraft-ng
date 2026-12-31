import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  calculatePolygon,
  parseCoordinateCsv,
  validateCoordinatePoints,
  formatDms,
  interiorAngles,
  pointFromAzimuthDistance
} from './geometry.mjs';
import { calculateTraverse, adjustTraverse } from './traverse.mjs';
import {
  createLineAnnotation,
  createCustomDrawingLayer,
  createPolylineAnnotation,
  createTextAnnotation,
  validateDrawingObjects,
  getDrawingCoordinates,
  drawingLineAppearance,
  normalizeDrawingLayers,
  getAnnotationLayerId,
  getVisibleDrawingObjects,
  isDrawingObjectLocked,
  parseDrawingVertices,
  screenPointToDrawingCoordinate,
  translateDrawingObject,
  defaultDrawingPlacement,
  normalizeTextSizeMm,
  normalizeRotationDeg,
  TEXT_SIZE_MM
} from './drawing.mjs';
import regularFontUrl from './DejaVuSans.ttf?url';
import boldFontUrl from './DejaVuSans-Bold.ttf?url';
import { createPdfFont } from './pdf-font.mjs';
import { createSurveyPlanModel, renderSurveyPlanSvg, buildSurveyPlanPdf, describePdfTextLoss, SURVEY_PLAN_TEMPLATES, SURVEY_PAGE_SIZES_MM, createFittedSurveyPlanModel, PLOT_SCALE_OPTIONS } from './survey-plan.mjs';
import { createSheetText, detectSheetTextCollisions } from './sheet-text.mjs';
import WelcomeScreen from './WelcomeScreen.jsx';
import SubdividePanel from './SubdividePanel.jsx';
import Tour from './Tour.jsx';
import { xlsToCsv } from './xls.mjs';
import { xlsxToCsv, isXlsxZip } from './xlsx.mjs';
import LegalDialog from './LegalDialog.jsx';
import { hasSeenTour, markTourSeen } from './tour.mjs';
import AuthPanel from './AuthPanel.jsx';
import { setWorkspace, getWorkspace, rememberLastUser, lastUserHint } from './workspace.mjs';
import { isStandaloneDisplay, isIosDevice, installHint } from './pwa-install.mjs';
import { buildDxf } from './dxf.mjs';
import { buildKml } from './kml.mjs';
import {
  saveProject as saveProjectRaw,
  copyLegacyProjectsToWorkspace,
  listProjects,
  getProject as getProjectRaw,
  deleteProject as deleteProjectRaw,
  isStaleLocalWrite,
  serializeProjectBackup,
  parseProjectBackup
} from './project-store.mjs';
import {
  getCurrentUser,
  listCloudProjects,
  getCloudProject,
  getCloudBaseline,
  setCloudBaseline,
  planCloudSync,
  createCloudProject,
  updateCloudProject,
  listCloudFiles,
  uploadCloudFile,
  downloadCloudFile,
  signOutAccount,
  saveAccountProfile
} from './cloud-sync.mjs';

const SAMPLE_POINTS = [
  { id: '1', easting: 500000, northing: 760250, beaconId: 'BM-01' },
  { id: '2', easting: 500016.5, northing: 760250, beaconId: 'BM-02' },
  { id: '3', easting: 500017, northing: 760220, beaconId: 'BM-03' },
  { id: '4', easting: 500000.5, northing: 760220, beaconId: 'BM-04' }
];

const SAMPLE_TRAVERSE = [
  { id: '1', distance: 10, azimuthDegrees: 0 },
  { id: '2', distance: 10, azimuthDegrees: 90 },
  { id: '3', distance: 10, azimuthDegrees: 180 },
  { id: '4', distance: 10, azimuthDegrees: 270 }
];

function fmt(value, digits = 3) {
  return Number(value).toLocaleString('en-NG', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[character]));
}

// Edits one leg of the parcel by distance and whole-circle azimuth. Values are applied on
// blur / Enter so typing is never fought by the live recalculation.
function LegEditor({ title, segment, unit, onCommit }) {
  const [distance, setDistance] = useState(null);
  const [azimuth, setAzimuth] = useState(null);
  const commit = () => {
    if (distance === null && azimuth === null) return;
    onCommit(azimuth ?? segment.azimuthDegrees, distance ?? segment.distance);
    setDistance(null);
    setAzimuth(null);
  };
  const onKey = event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } };
  return <div className="leg-editor">
    <strong>{title}</strong>
    <label>Distance ({unit})<input type="number" step="any" min="0" value={distance ?? Number(segment.distance.toFixed(3))} onChange={event => setDistance(event.target.value)} onBlur={commit} onKeyDown={onKey} /></label>
    <label>Azimuth (°)<input type="number" step="any" value={azimuth ?? Number(segment.azimuthDegrees.toFixed(5))} onChange={event => setAzimuth(event.target.value)} onBlur={commit} onKeyDown={onKey} /></label>
    <small>{segment.quadrantBearing} · {formatDms(segment.azimuthDegrees, 1).text}</small>
  </div>;
}

function Plot({ points, result, annotations = [], layers = [], editable = false, placement = null, onPlacePoint, onAnnotationMove, onAnnotationTranslate, onAnnotationRotate, parcelEditable = false, selectedParcelIndex = null, onParcelSelect, onParcelPointMove, onParcelEditStart, onParcelEditEnd, onAnnotationEditStart, onAnnotationEditEnd }) {
  const width = 760;
  const height = 510;
  const pad = 78;
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedAnnotationId, setSelectedAnnotationId] = useState(null);
  const dragRef = useRef(null);
  const svgRef = useRef(null);
  const [hoverPoint, setHoverPoint] = useState(null);
  const validAnnotations = annotations.filter(annotation =>
    validateDrawingObjects([annotation]).valid
  );

  if ((!result || result.points.length < 3) && validAnnotations.length === 0 && !placement) {
    return <div className="plot-empty">Add valid parcel coordinates or drawing annotations to see the drawing.</div>;
  }

  const coordinateList = [
    ...(result?.points ?? []),
    ...getDrawingCoordinates(validAnnotations)
  ];
  if (!coordinateList.length && !placement) return <div className="plot-empty">No drawable coordinates found.</div>;

  const emptyView = coordinateList.length === 0;
  const minE = emptyView ? -50 : Math.min(...coordinateList.map(point => Number(point.easting)));
  const maxE = emptyView ? 50 : Math.max(...coordinateList.map(point => Number(point.easting)));
  const minN = emptyView ? -33 : Math.min(...coordinateList.map(point => Number(point.northing)));
  const maxN = emptyView ? 33 : Math.max(...coordinateList.map(point => Number(point.northing)));
  const spanE = Math.max(maxE - minE, 0.001);
  const spanN = Math.max(maxN - minN, 0.001);
  const scale = Math.min((width - pad * 2) / spanE, (height - pad * 2) / spanN, 200);
  const centerE = (minE + maxE) / 2;
  const centerN = (minN + maxN) / 2;
  const view = ['vertex', 'move', 'rotate', 'parcel'].includes(dragRef.current?.type) ? dragRef.current.view : { centerE, centerN, scale, zoom, pan };
  const toScreen = point => ({
    x: width / 2 + view.pan.x + (Number(point.easting) - view.centerE) * view.scale * view.zoom,
    y: height / 2 + view.pan.y - (Number(point.northing) - view.centerN) * view.scale * view.zoom
  });

  const pointerToViewBox = event => {
    const svg = svgRef.current;
    const rect = svg?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    try {
      const matrix = svg.getScreenCTM?.();
      if (matrix && svg.createSVGPoint) {
        const browserPoint = svg.createSVGPoint();
        browserPoint.x = event.clientX;
        browserPoint.y = event.clientY;
        const localPoint = browserPoint.matrixTransform(matrix.inverse());
        return { x: localPoint.x, y: localPoint.y };
      }
    } catch {
      // Use the proportional viewBox fallback below if SVG matrix conversion is unavailable.
    }
    return {
      x: (event.clientX - rect.left) * width / rect.width,
      y: (event.clientY - rect.top) * height / rect.height
    };
  };

  const pointerToCoordinate = (event, v) => {
    const viewBoxPoint = pointerToViewBox(event);
    if (!viewBoxPoint) return null;
    try {
      return screenPointToDrawingCoordinate(viewBoxPoint, {
        width, height, centerE: v.centerE, centerN: v.centerN, scale: v.scale, zoom: v.zoom, pan: v.pan
      });
    } catch {
      // Ignore transient pointer coordinates outside a valid SVG view.
      return null;
    }
  };

  const startPan = event => {
    if (event.button !== 0 || ['vertex', 'move', 'rotate', 'parcel'].includes(dragRef.current?.type)) return;
    if (placement) {
      const coordinate = pointerToCoordinate(event, { centerE, centerN, scale, zoom, pan });
      if (coordinate) onPlacePoint?.({
        easting: Math.round(coordinate.easting * 1000) / 1000,
        northing: Math.round(coordinate.northing * 1000) / 1000
      });
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      type: 'pan',
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      panX: pan.x,
      panY: pan.y
    };
  };

  const movePan = event => {
    const drag = dragRef.current;
    if (!drag) {
      if (placement) setHoverPoint(pointerToViewBox(event));
      return;
    }
    if (drag.pointerId !== event.pointerId) return;
    if (drag.type === 'vertex') {
      const coordinate = pointerToCoordinate(event, drag.view);
      if (coordinate) onAnnotationMove?.(drag.annotationId, drag.vertexIndex, coordinate);
      return;
    }
    if (drag.type === 'parcel') {
      const coordinate = pointerToCoordinate(event, drag.view);
      if (coordinate) onParcelPointMove?.(drag.index, {
        easting: Math.round(coordinate.easting * 1000) / 1000,
        northing: Math.round(coordinate.northing * 1000) / 1000
      });
      return;
    }
    if (drag.type === 'move') {
      const coordinate = pointerToCoordinate(event, drag.view);
      if (!coordinate) return;
      const dE = coordinate.easting - drag.last.easting;
      const dN = coordinate.northing - drag.last.northing;
      if (dE === 0 && dN === 0) return;
      drag.last = coordinate;
      onAnnotationTranslate?.(drag.annotationId, dE, dN);
      return;
    }
    if (drag.type === 'rotate') {
      const point = pointerToViewBox(event);
      if (!point) return;
      let angle = Math.atan2(-(point.y - drag.anchor.y), point.x - drag.anchor.x) * 180 / Math.PI;
      if (event.shiftKey) angle = Math.round(angle / 15) * 15;
      onAnnotationRotate?.(drag.annotationId, Math.round(angle * 10) / 10);
      return;
    }
    if (drag.type !== 'pan') return;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    setPan({
      x: drag.panX + (event.clientX - drag.clientX) * width / rect.width,
      y: drag.panY + (event.clientY - drag.clientY) * height / rect.height
    });
  };

  const startParcelDrag = (event, index) => {
    if (placement || event.button !== 0) return;
    event.stopPropagation();
    onParcelSelect?.(index);
    if (!parcelEditable) return;
    event.preventDefault();
    onParcelEditStart?.();
    svgRef.current?.setPointerCapture?.(event.pointerId);
    dragRef.current = { type: 'parcel', pointerId: event.pointerId, index, view: { centerE, centerN, scale, zoom, pan: { ...pan } } };
  };

  const startRotateDrag = (event, annotation, anchorScreen) => {
    if (!editable || event.button !== 0 || isDrawingObjectLocked(annotation, layers)) return;
    event.preventDefault();
    event.stopPropagation();
    onAnnotationEditStart?.();
    svgRef.current?.setPointerCapture?.(event.pointerId);
    dragRef.current = { type: 'rotate', pointerId: event.pointerId, annotationId: annotation.id, anchor: anchorScreen, view: { centerE, centerN, scale, zoom, pan: { ...pan } } };
  };

  const startMoveDrag = (event, annotation) => {
    if (placement) return;
    event.stopPropagation();
    setSelectedAnnotationId(annotation.id);
    if (!editable || event.button !== 0 || isDrawingObjectLocked(annotation, layers)) return;
    const v = { centerE, centerN, scale, zoom, pan: { ...pan } };
    const start = pointerToCoordinate(event, v);
    if (!start) return;
    event.preventDefault();
    onAnnotationEditStart?.();
    svgRef.current?.setPointerCapture?.(event.pointerId);
    dragRef.current = { type: 'move', pointerId: event.pointerId, annotationId: annotation.id, last: start, view: v };
  };

  const startVertexDrag = (event, annotation, vertexIndex) => {
    if (!editable || isDrawingObjectLocked(annotation, layers)) return;
    event.preventDefault();
    event.stopPropagation();
    onAnnotationEditStart?.();
    setSelectedAnnotationId(annotation.id);
    const svg = svgRef.current;
    svg?.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      type: 'vertex',
      pointerId: event.pointerId,
      annotationId: annotation.id,
      vertexIndex,
      view: { centerE, centerN, scale, zoom, pan: { ...pan } }
    };
  };

  const endPointer = event => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (['vertex', 'move', 'rotate'].includes(drag.type)) onAnnotationEditEnd?.();
    if (drag.type === 'parcel') onParcelEditEnd?.();
    try {
      if (svgRef.current?.hasPointerCapture?.(event.pointerId)) {
        svgRef.current.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Pointer capture may already have been released by the browser.
    }
  };

  const zoomIn = () => setZoom(current => Math.min(8, current * 1.25));
  const zoomOut = () => setZoom(current => Math.max(0.5, current / 1.25));
  const fitDrawing = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSelectedAnnotationId(null);
  };
  const coords = result?.points.map(toScreen) ?? [];
  const parcelAngles = result ? interiorAngles(result) : [];
  const parcelCentre = coords.length ? { x: coords.reduce((sum, p) => sum + p.x, 0) / coords.length, y: coords.reduce((sum, p) => sum + p.y, 0) / coords.length } : { x: 0, y: 0 };

  const renderHandles = (annotation, vertices) => {
    if (!editable || selectedAnnotationId !== annotation.id || isDrawingObjectLocked(annotation, layers)) return null;
    return vertices.map(({ point, index, label }) => {
      const screen = toScreen(point);
      return <circle
        key={annotation.id + '-handle-' + index}
        className="plot-vertex-handle"
        cx={screen.x}
        cy={screen.y}
        r="7"
        fill="#fff"
        stroke={layers.find(layer => layer.id === getAnnotationLayerId(annotation, layers))?.color ?? '#1d7954'}
        strokeWidth="2.5"
        role="button"
        aria-label={label}
        title="Drag to move, or use arrow keys for a one-screen-pixel nudge"
        tabIndex="0"
        onPointerDown={event => startVertexDrag(event, annotation, index)}
        onKeyDown={event => {
          const offsets = {
            ArrowLeft: [-1, 0], ArrowRight: [1, 0],
            ArrowUp: [0, 1], ArrowDown: [0, -1]
          };
          const offset = offsets[event.key];
          if (!offset) return;
          event.preventDefault();
          const unitStep = 1 / (view.scale * view.zoom);
          onAnnotationEditStart?.();
          onAnnotationMove?.(annotation.id, index, {
            easting: Number(point.easting) + offset[0] * unitStep,
            northing: Number(point.northing) + offset[1] * unitStep
          });
          onAnnotationEditEnd?.();
        }}
      />;
    });
  };

  return (
    <div className="plot-viewport">
      <div className="plot-viewport-toolbar" aria-label="Drawing viewport controls">
        <button type="button" className="button secondary" onClick={zoomOut} aria-label="Zoom out" disabled={zoom <= 0.5}>−</button>
        <span aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button type="button" className="button secondary" onClick={zoomIn} aria-label="Zoom in" disabled={zoom >= 8}>+</button>
        <button type="button" className="button secondary" onClick={fitDrawing}>Fit drawing</button>
        <small>{placement ? 'Click on the drawing to place points' : editable ? 'Drag a feature to move it; select it to drag its end handles' : 'Drag to pan · view only'}</small>
      </div>
      <svg ref={svgRef} className="plot-svg" viewBox={'0 0 ' + width + ' ' + height} role="img" aria-label="Survey drawing with parcel and coordinate-anchored annotations"
        onPointerDown={startPan} onPointerMove={movePan} onPointerUp={endPointer} onPointerCancel={endPointer}
        onPointerLeave={() => setHoverPoint(null)}
        style={{ touchAction: 'none', cursor: placement ? 'crosshair' : dragRef.current ? (dragRef.current.type === 'vertex' ? 'crosshair' : 'grabbing') : 'grab' }}>
        <defs>
          <pattern id="plot-grid" width="28" height="28" patternUnits="userSpaceOnUse">
            <path d="M 28 0 L 0 0 0 28" fill="none" stroke="#e8eef0" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width={width} height={height} fill="#fbfcfc" />
        <rect width={width} height={height} fill="url(#plot-grid)" />
        {validAnnotations.filter(annotation => annotation.kind === 'line' || annotation.kind === 'polyline').map(annotation => {
          const screenPoints = annotation.kind === 'polyline'
            ? annotation.vertices.map(toScreen)
            : [toScreen(annotation.start), toScreen(annotation.end)];
          const first = screenPoints[0];
          const last = screenPoints[screenPoints.length - 1];
          const middle = screenPoints[Math.floor(screenPoints.length / 2)];
          const layer = layers.find(item => item.id === getAnnotationLayerId(annotation, layers));
          const style = drawingLineAppearance(annotation.category, layer);
          const dash = annotation.lineStyle === 'dashed' ? '8 5' : annotation.lineStyle === 'dotted' ? '2 4' : undefined;
          const vertices = annotation.kind === 'polyline'
            ? annotation.vertices.map((point, index) => ({ point, index, label: 'Drag vertex ' + (index + 1) + ' of ' + annotation.label }))
            : [
                { point: annotation.start, index: 0, label: 'Drag start of ' + annotation.label },
                { point: annotation.end, index: 1, label: 'Drag end of ' + annotation.label }
              ];
          return (
            <g key={annotation.id} className={editable ? 'plot-annotation editable' : 'plot-annotation'}
              style={placement ? { pointerEvents: 'none' } : undefined}
              onPointerDown={editable ? event => startMoveDrag(event, annotation) : undefined}>
              {annotation.kind === 'polyline'
                ? <polyline points={screenPoints.map(point => point.x + ',' + point.y).join(' ')}
                    fill="none" stroke={style.color} strokeWidth={style.width + (selectedAnnotationId === annotation.id && editable ? 2 : 0)}
                    strokeDasharray={dash} strokeLinecap="round" strokeLinejoin="round" />
                : <line x1={first.x} y1={first.y} x2={last.x} y2={last.y}
                    stroke={style.color} strokeWidth={style.width + (selectedAnnotationId === annotation.id && editable ? 2 : 0)}
                    strokeDasharray={dash} strokeLinecap="round" />}
              {editable && <polyline points={screenPoints.map(point => point.x + ',' + point.y).join(' ')}
                fill="none" stroke="transparent" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round"
                style={{ cursor: isDrawingObjectLocked(annotation, layers) ? 'not-allowed' : 'move', pointerEvents: 'stroke' }} />}
              <text x={middle.x} y={middle.y - 8} textAnchor="middle" className="annotation-label">{annotation.label}</text>
              {renderHandles(annotation, vertices)}
            </g>
          );
        })}
        {result && coords.length >= 3 && (
          <>
            <polygon points={coords.map(point => point.x + ',' + point.y).join(' ')}
              fill="#e3f1e9" stroke="#237b53" strokeWidth="2.8" strokeLinejoin="round" />
            {coords.map((point, index) => {
              const next = coords[(index + 1) % coords.length];
              const segment = result.segments[index];
              const previous = coords[(index + coords.length - 1) % coords.length];
              const angle = parcelAngles[index];
              const selected = parcelEditable && selectedParcelIndex === index;
              // Angle label sits inside the corner, along the bisector of the two edges.
              const unit = (from, to) => { const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1; return { x: dx / len, y: dy / len }; };
              const a = unit(point, previous), b = unit(point, next);
              const bis = { x: a.x + b.x, y: a.y + b.y };
              const bisLen = Math.hypot(bis.x, bis.y);
              const inward = bisLen > 1e-6 ? { x: bis.x / bisLen, y: bis.y / bisLen } : { x: -a.y, y: a.x };
              const angleAt = { x: point.x + inward.x * 30, y: point.y + inward.y * 30 };
              // Bearing label sits just outside the edge (away from the parcel centre) so it never sits on the line.
              const midX = (point.x + next.x) / 2, midY = (point.y + next.y) / 2;
              let nx = -(next.y - point.y), ny = next.x - point.x;
              const nLen = Math.hypot(nx, ny) || 1; nx /= nLen; ny /= nLen;
              if ((midX - parcelCentre.x) * nx + (midY - parcelCentre.y) * ny < 0) { nx = -nx; ny = -ny; }
              const bearingAt = Math.abs(nx) > 0.6
                ? { x: midX + nx * 8, y: midY + 3, anchor: nx > 0 ? 'start' : 'end' }
                : { x: midX, y: midY + 15, anchor: 'middle' }; // distance label sits above the edge, bearing below
              return (
                <g key={result.points[index].id + '-' + index}>
                  {parcelEditable && <circle cx={point.x} cy={point.y} r="13" fill="transparent" style={{ cursor: 'grab' }}
                    onPointerDown={event => startParcelDrag(event, index)} role="button" tabIndex="0"
                    aria-label={'Drag point ' + result.points[index].id + ' of the parcel'}
                    onKeyDown={event => {
                      const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
                      const offset = offsets[event.key];
                      if (!offset) return;
                      event.preventDefault();
                      onParcelSelect?.(index);
                      const step = 1 / (view.scale * view.zoom);
                      onParcelEditStart?.();
                      onParcelPointMove?.(index, {
                        easting: Math.round((Number(result.points[index].easting) + offset[0] * step) * 1000) / 1000,
                        northing: Math.round((Number(result.points[index].northing) + offset[1] * step) * 1000) / 1000
                      });
                      onParcelEditEnd?.();
                    }} />}
                  <circle cx={point.x} cy={point.y} r={selected ? 7 : 5} fill={selected ? '#f2c14e' : '#1f7650'} stroke={selected ? '#7a5410' : '#fff'} strokeWidth="2" pointerEvents="none" />
                  <text x={point.x + 10} y={point.y - 10} className="point-label" pointerEvents="none">P{result.points[index].id}</text>
                  <text x={(point.x + next.x) / 2} y={(point.y + next.y) / 2 - 9} className="segment-label" pointerEvents="none">
                    {fmt(segment.distance, 2)} m
                  </text>
                  {parcelEditable && <>
                    <text x={bearingAt.x} y={bearingAt.y} className="segment-bearing" textAnchor={bearingAt.anchor} pointerEvents="none">{segment.quadrantBearing}</text>
                    <text x={angleAt.x} y={angleAt.y + 3} className="vertex-angle" textAnchor="middle" pointerEvents="none">{formatDms(angle, 0).text}</text>
                  </>}
                </g>
              );
            })}
          </>
        )}
        {validAnnotations.filter(annotation => annotation.kind === 'label').map(annotation => {
          const point = toScreen(annotation.anchor);
          const sizePx = 11 * normalizeTextSizeMm(annotation.textSizeMm) / TEXT_SIZE_MM.default;
          const rotation = normalizeRotationDeg(annotation.rotationDeg);
          const layerColor = layers.find(layer => layer.id === getAnnotationLayerId(annotation, layers))?.color ?? '#a46a32';
          const rad = rotation * Math.PI / 180;
          const handleDistance = Math.max(44, String(annotation.label).length * sizePx * 0.6 + 16);
          const handle = { x: point.x + handleDistance * Math.cos(rad), y: point.y - handleDistance * Math.sin(rad) };
          const showRotate = editable && selectedAnnotationId === annotation.id && !isDrawingObjectLocked(annotation, layers) && !placement;
          return <g key={annotation.id}
            style={placement ? { pointerEvents: 'none' } : undefined}
            onPointerDown={editable ? event => startMoveDrag(event, annotation) : undefined}>
            <g transform={'rotate(' + (-rotation) + ' ' + point.x + ' ' + point.y + ')'}>
              {editable && <rect x={point.x - 4} y={point.y - sizePx - 2} width={String(annotation.label).length * sizePx * 0.62 + 12} height={sizePx + 8} fill="transparent" style={{ cursor: isDrawingObjectLocked(annotation, layers) ? 'not-allowed' : 'move' }} />}
              <text x={point.x + 7} y={point.y - 2} className="annotation-label" fontSize={sizePx} fill={layerColor}>{annotation.label}</text>
            </g>
            <circle cx={point.x} cy={point.y} r="3.5" fill="#a46a32" />
            {showRotate && <>
              <line x1={point.x} y1={point.y} x2={handle.x} y2={handle.y} stroke="#a46a32" strokeWidth="1.2" strokeDasharray="3 3" pointerEvents="none" />
              <circle className="plot-rotate-handle" cx={handle.x} cy={handle.y} r="7" fill="#fff4e3" stroke="#a46a32" strokeWidth="2.2" role="button" tabIndex="0"
                aria-label={'Rotate label ' + annotation.label} title="Drag to rotate (hold Shift for 15° steps) · arrow keys nudge by 1°"
                style={{ cursor: 'grab', touchAction: 'none' }}
                onPointerDown={event => startRotateDrag(event, annotation, point)}
                onKeyDown={event => {
                  const step = { ArrowLeft: 1, ArrowDown: 1, ArrowRight: -1, ArrowUp: -1 }[event.key];
                  if (!step) return;
                  event.preventDefault();
                  onAnnotationEditStart?.();
                  onAnnotationRotate?.(annotation.id, rotation + step);
                  onAnnotationEditEnd?.();
                }} />
            </>}
            {renderHandles(annotation, [{ point: annotation.anchor, index: null, label: 'Drag label ' + annotation.label }])}
          </g>;
        })}
        {placement && (() => {
          const placed = placement.pending.map(toScreen);
          const trail = hoverPoint ? [...placed, hoverPoint] : placed;
          return <g className="plot-placement-preview" pointerEvents="none">
            {trail.length > 1 && <polyline points={trail.map(point => point.x + ',' + point.y).join(' ')} fill="none" stroke="#c0701f" strokeWidth="2.5" strokeDasharray="6 4" strokeLinecap="round" strokeLinejoin="round" />}
            {placed.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="5" fill="#fff" stroke="#c0701f" strokeWidth="2.5" />)}
            {hoverPoint && <circle cx={hoverPoint.x} cy={hoverPoint.y} r="4" fill="#c0701f" opacity="0.7" />}
          </g>;
        })()}
        <g transform="translate(690 54)">
          <text x="0" y="-13" textAnchor="middle" className="north-letter">N</text>
          <path d="M0 -7 L-10 18 L0 12 L10 18 Z" fill="#183847" />
          <path d="M0 12 L0 28" stroke="#183847" strokeWidth="2" />
        </g>
        <text x="22" y={height - 18} className="plot-note">Grid-coordinate preview · not a certified plan</text>
      </svg>
    </div>
  );
}

// Several tabs can have the same project open and each autosaves its whole state, so
// the last tab to save would silently erase the other's edits. Each tab remembers the
// timestamp it last loaded or saved per project and refuses to write over a newer copy.
const knownStoredStamps = new Map();

async function getProject(id) {
  const record = await getProjectRaw(id);
  if (record) knownStoredStamps.set(record.id, record.updatedAt);
  return record;
}

async function deleteProject(id) {
  await deleteProjectRaw(id);
  knownStoredStamps.delete(id);
}

async function saveProject(input, { interactive = true } = {}) {
  if (input?.id) {
    const stored = await getProjectRaw(input.id);
    if (stored && isStaleLocalWrite(knownStoredStamps.get(input.id), stored.updatedAt)) {
      const proceed = interactive && window.confirm('This project was saved from another tab or window after you opened it here. Saving now will replace those changes. Save anyway?');
      if (!proceed) {
        const conflict = new Error('This project was changed in another tab or window after it was opened here, so it was not saved. Reopen it from Saved projects to see the other changes.');
        conflict.code = 'STALE_LOCAL_PROJECT';
        throw conflict;
      }
    }
  }
  const record = await saveProjectRaw(input);
  knownStoredStamps.set(record.id, record.updatedAt);
  return record;
}

// Full Unicode PDF fonts (DejaVu Sans, see DejaVu-LICENSE.txt). They are fetched only when a
// PDF is exported. If they cannot be loaded (for example offline on first use) the PDF falls
// back to Helvetica and the person is asked before any character is substituted.
let pdfFontsPromise = null;
function loadPdfFonts() {
  if (!pdfFontsPromise) {
    const fetchBytes = async url => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Font download failed (' + response.status + ').');
      return new Uint8Array(await response.arrayBuffer());
    };
    pdfFontsPromise = Promise.all([fetchBytes(regularFontUrl), fetchBytes(boldFontUrl)])
      .then(([regular, bold]) => ({
        regular: createPdfFont(regular, { name: 'DejaVuSans' }),
        bold: createPdfFont(bold, { name: 'DejaVuSans-Bold' })
      }))
      .catch(() => { pdfFontsPromise = null; return null; });
  }
  return pdfFontsPromise;
}

const EMPTY_PLAN_DETAILS = Object.freeze({ propertyOwner: '', locality: '', lga: '', state: '', surveyorName: '', surveyorRegistration: '', surveyorAddress: '', surveyorPhone: '', surveyorEmail: '', planNumber: '', surveyDate: '' });

export default function App() {
  const [points, setPoints] = useState(SAMPLE_POINTS);
  const [unit, setUnit] = useState('m');
  const [crs, setCrs] = useState('UTM Zone 31N');
  const [crsConfirmed, setCrsConfirmed] = useState(false);
  const [activeTab, setActiveTab] = useState('parcel');
  const [projectName, setProjectName] = useState('Untitled survey project');
  const [projectStatus, setProjectStatus] = useState('in-progress');
  const [message, setMessage] = useState('Sample coordinates loaded. Replace them with field data before using this workspace.');
  const [importErrors, setImportErrors] = useState([]);
  const [traverseSides, setTraverseSides] = useState(SAMPLE_TRAVERSE);
  const [adjustmentMethod, setAdjustmentMethod] = useState('bowditch');
  const [traverseResult, setTraverseResult] = useState(null);
  const [traverseError, setTraverseError] = useState('');
  const [annotations, setAnnotations] = useState([]);
  const [annotationHistory, setAnnotationHistory] = useState({ canUndo: false, canRedo: false });
  const annotationHistoryRef = useRef({ past: [], future: [] });
  const annotationsRef = useRef(annotations);
  const annotationGestureRef = useRef(null);
  const [drawingLayers, setDrawingLayers] = useState(() => normalizeDrawingLayers());
  const [annotationLayerId, setAnnotationLayerId] = useState('roads');
  const [newLayerName, setNewLayerName] = useState('');
  const [newLayerColor, setNewLayerColor] = useState('#526d7a');
  const [polylineCoordinates, setPolylineCoordinates] = useState('');
  const [planDetails, setPlanDetails] = useState({ ...EMPTY_PLAN_DETAILS });
  const [pageSize, setPageSize] = useState('A4');
  const [planScale, setPlanScale] = useState('500');
  const [templateId, setTemplateId] = useState('cadastral');
  const [planTitle, setPlanTitle] = useState('SURVEY PLAN');
  const [scaleFactorNote, setScaleFactorNote] = useState('');
  const [includeCoordinateSchedule, setIncludeCoordinateSchedule] = useState(true);
  const [showCoordinateGrid, setShowCoordinateGrid] = useState(false);
  const [planOffsetXmm, setPlanOffsetXmm] = useState('0');
  const [planOffsetYmm, setPlanOffsetYmm] = useState('0');
  const [sheetText, setSheetText] = useState([]);
  const [selectedSheetTextId, setSelectedSheetTextId] = useState('');
  const [newSheetTextValue, setNewSheetTextValue] = useState('FIELD NOTE');
  const [lineCategory, setLineCategory] = useState('road');
  const [lineLabel, setLineLabel] = useState('EXISTING ROAD');
  const [lineStyle, setLineStyle] = useState('dashed');
  const [startEasting, setStartEasting] = useState('');
  const [startNorthing, setStartNorthing] = useState('');
  const [endEasting, setEndEasting] = useState('');
  const [endNorthing, setEndNorthing] = useState('');
  const [annotationErrors, setAnnotationErrors] = useState([]);
  const [directEditEnabled, setDirectEditEnabled] = useState(false);
  const [labelTextSize, setLabelTextSize] = useState(String(TEXT_SIZE_MM.default));
  const [labelRotation, setLabelRotation] = useState('0');
  const [installPrompt, setInstallPrompt] = useState(null);
  const [appInstalled, setAppInstalled] = useState(() => isStandaloneDisplay(window));
  useEffect(() => {
    const onPrompt = event => { event.preventDefault(); setInstallPrompt(event); };
    const onInstalled = () => { setAppInstalled(true); setInstallPrompt(null); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled); };
  }, []);
  const installApp = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    try { await installPrompt.userChoice; } catch { /* dismissed */ }
    setInstallPrompt(null);
  };
  const [legalDoc, setLegalDoc] = useState(null);
  const [tourOpen, setTourOpen] = useState(false);
  const installInfo = installHint({ installed: appInstalled, canPrompt: Boolean(installPrompt), ios: isIosDevice(navigator) });
  const [selectedParcelIndex, setSelectedParcelIndex] = useState(null);
  const [parcelMoveNotice, setParcelMoveNotice] = useState('');
  const [parcelUndoCount, setParcelUndoCount] = useState(0);
  const pointsRef = useRef([]);
  const parcelUndoRef = useRef([]);
  const parcelGestureRef = useRef(null);
  const [placing, setPlacing] = useState(false);
  const [pendingPoints, setPendingPoints] = useState([]);
  const activeProjectIdRef = useRef(null);
  const [activeProjectId, setActiveProjectId] = useState(null);
  activeProjectIdRef.current = activeProjectId;
  const [autoSaveStatus, setAutoSaveStatus] = useState('not-saved');
  const [autoSaveError, setAutoSaveError] = useState('');
  const [savedProjects, setSavedProjects] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [cloudStatus, setCloudStatus] = useState('checking');
  const [offlineAccess, setOfflineAccess] = useState(false);
  const [cloudUser, setCloudUser] = useState(null);
  // First-time users (no "seen" flag for this account in this browser) are taken on the tour automatically.
  useEffect(() => {
    if (cloudStatus === 'connected' && cloudUser?.id && !hasSeenTour(window.localStorage, cloudUser.id)) setTourOpen(true);
  }, [cloudStatus, cloudUser?.id]);
  const closeTour = () => { setTourOpen(false); markTourSeen(window.localStorage, cloudUser?.id); };
  const [workspaceKey, setWorkspaceKey] = useState('guest');
  const [cloudProjects, setCloudProjects] = useState([]);
  const [cloudSelectedProjectId, setCloudSelectedProjectId] = useState('');
  const [cloudFiles, setCloudFiles] = useState([]);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudNotice, setCloudNotice] = useState('Checking your sign-in and cloud storage…');
  const [cloudError, setCloudError] = useState('');
  const fileInput = useRef(null);
  const backupInput = useRef(null);
  const sheetTextDragRef = useRef(null);

  const syncAnnotationHistory = () => {
    const { past, future } = annotationHistoryRef.current;
    setAnnotationHistory({ canUndo: past.length > 0, canRedo: future.length > 0 });
  };

  const rememberAnnotationSnapshot = snapshot => {
    const { past } = annotationHistoryRef.current;
    annotationHistoryRef.current = { past: [...past, snapshot].slice(-50), future: [] };
    syncAnnotationHistory();
  };

  const replaceAnnotationState = next => {
    const safeNext = Array.isArray(next) ? next : [];
    annotationsRef.current = safeNext;
    annotationGestureRef.current = null;
    annotationHistoryRef.current = { past: [], future: [] };
    setAnnotations(safeNext);
    setAnnotationHistory({ canUndo: false, canRedo: false });
  };

  const setAnnotationsWithHistory = (updater, { recordHistory = true } = {}) => {
    const current = annotationsRef.current;
    const next = typeof updater === 'function' ? updater(current) : updater;
    if (next === current) return;
    if (recordHistory && annotationGestureRef.current === null) rememberAnnotationSnapshot(current);
    annotationsRef.current = next;
    setAnnotations(next);
  };

  const beginAnnotationEdit = () => {
    if (annotationGestureRef.current === null) annotationGestureRef.current = annotationsRef.current;
  };

  const endAnnotationEdit = () => {
    const before = annotationGestureRef.current;
    annotationGestureRef.current = null;
    if (before && before !== annotationsRef.current) rememberAnnotationSnapshot(before);
  };

  const undoAnnotationEdit = () => {
    if (annotationGestureRef.current) endAnnotationEdit();
    const { past, future } = annotationHistoryRef.current;
    if (!past.length) return;
    const previous = past[past.length - 1];
    annotationHistoryRef.current = { past: past.slice(0, -1), future: [annotationsRef.current, ...future].slice(0, 50) };
    annotationsRef.current = previous;
    setAnnotations(previous);
    syncAnnotationHistory();
  };

  const redoAnnotationEdit = () => {
    if (annotationGestureRef.current) endAnnotationEdit();
    const { past, future } = annotationHistoryRef.current;
    if (!future.length) return;
    const next = future[0];
    annotationHistoryRef.current = { past: [...past, annotationsRef.current].slice(-50), future: future.slice(1) };
    annotationsRef.current = next;
    setAnnotations(next);
    syncAnnotationHistory();
  };

  // A project that has never been saved is not autosaved, so warn before the tab
  // closes if the person has changed the coordinates from the sample data.
  useEffect(() => {
    if (activeProjectId || JSON.stringify(points) === JSON.stringify(SAMPLE_POINTS)) return undefined;
    const warn = event => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [activeProjectId, points]);

  useEffect(() => {
    const handleDrawingHistoryShortcut = event => {
      if (activeTab !== 'drawing' || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      const key = event.key.toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redoAnnotationEdit();
        else undoAnnotationEdit();
      } else if (key === 'y' && !event.shiftKey) {
        event.preventDefault();
        redoAnnotationEdit();
      }
    };
    window.addEventListener('keydown', handleDrawingHistoryShortcut);
    return () => window.removeEventListener('keydown', handleDrawingHistoryShortcut);
  }, [activeTab]);

  pointsRef.current = points;
  const validation = useMemo(() => validateCoordinatePoints(points), [points]);
  const polygonResult = useMemo(() => {
    if (!validation.valid) return null;
    try {
      return calculatePolygon(points, { unit });
    } catch {
      return null;
    }
  }, [points, unit, validation.valid]);

  const beginParcelEdit = () => {
    if (parcelGestureRef.current === null) parcelGestureRef.current = pointsRef.current;
  };
  const endParcelEdit = () => {
    const before = parcelGestureRef.current;
    parcelGestureRef.current = null;
    if (before && before !== pointsRef.current) {
      parcelUndoRef.current = [...parcelUndoRef.current, before].slice(-50);
      setParcelUndoCount(parcelUndoRef.current.length);
    }
  };
  const undoParcelEdit = () => {
    const previous = parcelUndoRef.current[parcelUndoRef.current.length - 1];
    if (!previous) return;
    parcelUndoRef.current = parcelUndoRef.current.slice(0, -1);
    setParcelUndoCount(parcelUndoRef.current.length);
    pointsRef.current = previous;
    setPoints(previous);
    setParcelMoveNotice('');
  };

  // Moves one parcel corner. A move that would make the boundary invalid (for example
  // self-intersecting or zero-area) is refused and the corner stays at its last valid place.
  const moveParcelPoint = (index, coordinate) => {
    const current = pointsRef.current;
    const target = current[index];
    const easting = Number(coordinate?.easting);
    const northing = Number(coordinate?.northing);
    if (!target || !Number.isFinite(easting) || !Number.isFinite(northing)) return false;
    if (Number(target.easting) === easting && Number(target.northing) === northing) return true;
    const candidate = current.map((point, pointIndex) => pointIndex === index ? { ...point, easting, northing } : point);
    const check = validateCoordinatePoints(candidate);
    if (!check.valid) {
      setParcelMoveNotice('Move refused: ' + check.errors[0]);
      return false;
    }
    try { calculatePolygon(candidate, { unit }); } catch (error) {
      setParcelMoveNotice('Move refused: ' + error.message);
      return false;
    }
    pointsRef.current = candidate;
    setPoints(candidate);
    setParcelMoveNotice('');
    return true;
  };

  // Sets a leg by azimuth and distance from its start corner; the leg's end corner moves.
  const setParcelLeg = (legIndex, azimuthDegrees, distance) => {
    try {
      const ring = summary?.points;
      if (!ring) return;
      const endIndex = (legIndex + 1) % ring.length;
      const end = pointFromAzimuthDistance(ring[legIndex], azimuthDegrees, distance);
      beginParcelEdit();
      moveParcelPoint(endIndex, end);
      endParcelEdit();
    } catch (error) {
      setParcelMoveNotice(error.message);
    }
  };

  const setParcelCoordinate = (index, field, value) => {
    const target = pointsRef.current[index];
    if (!target || String(value).trim() === '') return;
    beginParcelEdit();
    moveParcelPoint(index, { easting: target.easting, northing: target.northing, [field]: Number(value) });
    endParcelEdit();
  };

  const updatePoint = (index, field, value) => {
    setPoints(current => current.map((point, pointIndex) =>
      pointIndex === index
        ? { ...point, [field]: field === 'id' || field === 'beaconId' ? value : value === '' ? '' : Number(value) }
        : point
    ));
  };

  const addPoint = () => {
    const last = points[points.length - 1];
    setPoints(current => [...current, {
      id: String(current.length + 1),
      easting: last && Number.isFinite(Number(last.easting)) ? Number(last.easting) + 10 : 0,
      northing: last && Number.isFinite(Number(last.northing)) ? Number(last.northing) : 0,
      beaconId: ''
    }]);
    setMessage('New point added. Enter its field coordinates.');
  };

  const importFile = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const parsed = parseCoordinateCsv(await readImportText(file));
      setImportErrors(parsed.errors);
      if (parsed.points.length >= 3) {
        const skipped = parsed.skippedRowCount ?? 0;
        if (skipped > 0 && !window.confirm(skipped + ' row(s) could not be read and were skipped, so the plotted parcel would be missing those vertices. Import the remaining ' + parsed.points.length + ' points anyway?')) {
          setMessage('Import cancelled. Existing points were kept; fix the skipped rows listed in the warnings and import again.');
          return;
        }
        if (points.length > 0 && !window.confirm('Replace the ' + points.length + ' coordinate row(s) currently in this project with ' + parsed.points.length + ' imported points?')) {
          setMessage('Import cancelled. Existing points were kept.');
          return;
        }
        setPoints(parsed.points);
        setMessage('Imported ' + parsed.points.length + ' coordinate points from ' + file.name + '.');
      } else {
        setMessage('Import did not contain enough valid coordinate rows. Existing points were kept.');
      }
    } catch (error) {
      setMessage('Could not read file: ' + error.message);
    } finally {
      event.target.value = '';
    }
  };

  const runTraverse = () => {
    try {
      const result = calculateTraverse(traverseSides);
      const adjusted = adjustTraverse(traverseSides, adjustmentMethod);
      setTraverseResult(adjusted);
      setTraverseError('');
      setMessage(
        'Traverse computed. Linear misclosure: ' + fmt(result.linearMisclosure, 4) +
        ' ' + unit + '. Adjusted coordinates are a separate result; raw observations remain unchanged.'
      );
    } catch (error) {
      setTraverseResult(null);
      setTraverseError(error.message);
    }
  };

  const updateTraverseSide = (index, field, value) => {
    setTraverseSides(current => current.map((side, sideIndex) =>
      sideIndex === index
        ? { ...side, [field]: value === '' ? '' : Number(value) }
        : side
    ));
  };

  const summary = polygonResult;
  const segments = summary?.segments ?? [];
  const planOptions = useMemo(() => summary ? {
    points, annotations, layers: drawingLayers, unit, pageSize, scale: planScale, crs, crsConfirmed, details: planDetails,
    templateId, planTitle, scaleFactorNote, includeCoordinateSchedule, showCoordinateGrid,
    placement: { xMm: planOffsetXmm, yMm: planOffsetYmm }, sheetText
  } : null, [summary, points, annotations, drawingLayers, unit, pageSize, planScale, crs, crsConfirmed, planDetails, templateId, planTitle, scaleFactorNote, includeCoordinateSchedule, showCoordinateGrid, planOffsetXmm, planOffsetYmm, sheetText]);
  // The preview shows exactly the scale that was chosen, so the drawing size follows the scale
  // menu. 'Auto fit' chooses the scale itself.
  const planModel = useMemo(() => {
    if (!planOptions) return null;
    try { return planScale === 'auto' ? createFittedSurveyPlanModel(planOptions) : createSurveyPlanModel(planOptions); }
    catch (error) { return { error: error.message }; }
  }, [planOptions, planScale]);
  // Export never fails just because the chosen scale is too big for the sheet: it uses the
  // nearest scale (and sheet / shift if needed) that fits, and says so.
  const exportModel = useMemo(() => {
    if (!planOptions || !planModel || planModel.error || planModel.fit?.fits) return planModel;
    try { return createFittedSurveyPlanModel(planOptions); } catch (error) { return { error: error.message }; }
  }, [planOptions, planModel]);
  const effectiveScale = String(exportModel?.scale ?? (planScale === 'auto' ? 500 : planScale));
  const effectivePageSize = exportModel?.fittedPageSize ?? pageSize;
  const exportAdjusted = Boolean(exportModel && exportModel !== planModel && !exportModel.error);
  const scaleNotice = exportModel && !exportModel.error
    ? exportModel.noFit ? 'The plan cannot be fitted even on the largest sheet (A1) at 1:50000. Reduce the number of points or labels.'
    : [
      exportModel.autoFit ? 'Auto fit: using 1:' + exportModel.fittedScale + '.' : '',
      exportAdjusted && exportModel.scaleAdjusted ? 'At 1:' + exportModel.requestedScale + ' the plan does not fit, so export will use 1:' + exportModel.fittedScale + '.' : '',
      exportAdjusted && exportModel.pageSizeAdjusted ? 'Export will use ' + exportModel.fittedPageSize.replace('-landscape', ' landscape') + ' instead of ' + exportModel.requestedPageSize.replace('-landscape', ' landscape') + ' because nothing fit the chosen sheet.' : '',
      exportModel.shifted ? 'The drawing is shifted on the sheet to keep labels and the north arrow clear.' : ''
    ].filter(Boolean).join(' ')
    : '';
  const applyExportFit = () => { if (exportModel?.fittedPageSize) setPageSize(exportModel.fittedPageSize); if (exportModel?.fittedScale) setPlanScale(String(exportModel.fittedScale)); };
  const exportReady = Boolean(exportModel && !exportModel.error && exportModel.fit?.fits);
  const planSvgMarkup = useMemo(() => planModel && !planModel.error
    ? renderSurveyPlanSvg(planModel)
    : '', [planModel]);
  const annotationValidation = validateDrawingObjects(annotations);
  const validAnnotationCount = annotations.filter(item => validateDrawingObjects([item]).valid).length;
  const visibleAnnotations = useMemo(() => getVisibleDrawingObjects(annotations, drawingLayers), [annotations, drawingLayers]);
  const layerCounts = useMemo(() => Object.fromEntries(drawingLayers.map(layer => [
    layer.id, annotations.filter(item => getAnnotationLayerId(item, drawingLayers) === layer.id).length
  ])), [annotations, drawingLayers]);

  const refreshSavedProjects = async () => {
    const projects = await listProjects();
    setSavedProjects(projects);
    setStorageAvailable(true);
    return projects;
  };

  const refreshCloudProjects = async () => {
    const projects = await listCloudProjects();
    setCloudProjects(projects);
    if (!cloudSelectedProjectId || !projects.some(project => project.id === cloudSelectedProjectId)) {
      const preferred = projects.find(project => project.id === activeProjectId) ?? projects[0];
      setCloudSelectedProjectId(preferred?.id ?? '');
    }
    return projects;
  };

  const refreshCloudFiles = async (projectId = cloudSelectedProjectId) => {
    if (!projectId) {
      setCloudFiles([]);
      return [];
    }
    const payload = await listCloudFiles(projectId);
    const files = Array.isArray(payload.files) ? payload.files : [];
    setCloudFiles(files);
    return files;
  };

  // Switch the local workspace to the verified account (or to signed-out use). The editor is
  // cleared so nothing from one account stays on screen or is autosaved into another.
  // Unsaved scratch work is kept only when signing in from a signed-out session.
  const enterWorkspace = userId => {
    const next = userId ? String(userId) : null;
    if (getWorkspace() === next) return;
    const carryScratch = getWorkspace() === null && next !== null && !activeProjectIdRef.current;
    setWorkspace(next);
    setWorkspaceKey(next ?? 'guest');
    setSavedProjects([]);
    setCloudProjects([]); setCloudFiles([]); setCloudSelectedProjectId('');
    if (!carryScratch) {
      resetEditor();
      setMessage(next ? 'Opened your account workspace.' : 'Signed out. Showing the signed-out workspace.');
    }
  };

  const signOut = async () => {
    try { await signOutAccount(); } catch { /* The local view is cleared either way. */ }
    rememberLastUser(null);
    setOfflineAccess(false);
    enterWorkspace(null);
    setCloudUser(null); setCloudProjects([]); setCloudFiles([]); setCloudSelectedProjectId('');
    setCloudStatus('signed-out'); setCloudError(''); setCloudNotice('Signed out.');
  };

  const SURVEYOR_PROFILE_KEYS = ['surveyorName', 'surveyorRegistration', 'surveyorAddress', 'surveyorPhone', 'surveyorEmail'];
  const saveSurveyorProfile = async () => {
    setCloudBusy(true); setCloudError('');
    try {
      const profile = Object.fromEntries(SURVEYOR_PROFILE_KEYS.map(key => [key, planDetails[key] ?? '']));
      const result = await saveAccountProfile(profile, planDetails.surveyorName || undefined);
      setCloudUser(result.user);
      setCloudNotice('Surveyor details saved to your profile. They fill new plans automatically when you sign in.');
    } catch (error) { setCloudError(error.message); setCloudNotice(error.message); }
    setCloudBusy(false);
  };

  const refreshCloudSession = async () => {
    setCloudStatus('checking');
    setCloudError('');
    try {
      const payload = await getCurrentUser();
      setCloudUser(payload.user ?? null);
      rememberLastUser(payload.user?.id);
      enterWorkspace(payload.user?.id);
      setOfflineAccess(false);
      try {
        if (payload.user?.id && !window.localStorage.getItem('surveydraft-ng-legacy-adopted')) {
          const copied = await copyLegacyProjectsToWorkspace();
          window.localStorage.setItem('surveydraft-ng-legacy-adopted', '1');
          if (copied) { setSavedProjects(await listProjects()); setMessage('Moved ' + copied + ' earlier local project(s) into your account workspace.'); }
        }
      } catch { /* Earlier drafts stay where they are; try again next sign-in. */ }
      const profile = payload.user?.profile;
      if (profile) {
        // Fill only empty surveyor fields so nothing typed on this plan is overwritten.
        setPlanDetails(previous => {
          const next = { ...previous };
          for (const key of SURVEYOR_PROFILE_KEYS) if (!String(previous[key] ?? '').trim() && profile[key]) next[key] = profile[key];
          return next;
        });
      }
      await refreshCloudProjects();
      setCloudStatus('connected');
      setCloudNotice('Signed in. Your cloud projects and private file storage are ready.');
    } catch (error) {
      setCloudUser(null);
      setCloudProjects([]);
      setCloudFiles([]);
      if (error.code === 'NETWORK_ERROR' && lastUserHint()) {
        // Offline: keep using the last verified account's local workspace on this device.
        enterWorkspace(lastUserHint());
        setOfflineAccess(true);
      } else {
        setOfflineAccess(false);
        if (error.code !== 'NETWORK_ERROR') rememberLastUser(null);
        enterWorkspace(null);
      }
      if (error.code === 'AUTH_NOT_CONFIGURED') {
        setCloudStatus('setup-required');
      } else if (error.code === 'AUTH_REQUIRED' || error.code === 'INVALID_ACCESS_TOKEN') {
        setCloudStatus('signed-out');
      } else {
        setCloudStatus('error');
      }
      setCloudError(error.message);
      setCloudNotice(error.message);
    }
  };

  const sameCloudProjectContent = (local, remote) => {
    if (!local || !remote) return false;
    const stripTimestamp = value => {
      const { updatedAt, ...content } = value;
      return content;
    };
    return JSON.stringify(stripTimestamp(local)) === JSON.stringify(stripTimestamp(remote));
  };

  const currentProjectInput = () => ({
    id: activeProjectId ?? undefined,
    name: projectName,
    status: projectStatus,
    unit, crs, crsConfirmed, points, annotations,
    planDetails, pageSize, planScale, templateId, planTitle, scaleFactorNote,
    includeCoordinateSchedule, showCoordinateGrid, planOffsetXmm, planOffsetYmm, layers: drawingLayers, sheetText
  });

  const getCurrentProjectRecord = async () => {
    const input = currentProjectInput();
    if (activeProjectId) {
      try {
        const existing = await getProject(activeProjectId);
        const comparison = { ...input, createdAt: existing.createdAt, updatedAt: existing.updatedAt };
        if (sameCloudProjectContent(comparison, existing)) return existing;
      } catch {
        // Create the local record below if the active project cannot be found.
      }
    }
    return saveProject(input);
  };

  // The PDF font cannot draw every character (e.g. Yoruba under-dot vowels). Never
  // print different text silently: show exactly what will change and ask first.
  const confirmPdfTextLoss = (model, fonts) => {
    const losses = describePdfTextLoss(model, { fonts: fonts ?? undefined });
    if (!losses.length) return true;
    const lines = losses.slice(0, 6).map(item => '"' + item.original + '" will print as "' + item.printed + '"');
    return window.confirm('The PDF font cannot print some characters exactly:\n\n' + lines.join('\n') +
      (losses.length > 6 ? '\n...and ' + (losses.length - 6) + ' more' : '') +
      '\n\nThe on-screen preview shows the original text. Export the PDF with these substitutions?');
  };

  const syncOneProject = async localRecord => {
    // Fetch only this project (not every cloud project) and decide from the
    // timestamp this device last synchronised, so edits made on another device
    // are never overwritten just because this device's clock or edit is newer.
    const remote = await getCloudProject(localRecord.id);
    const plan = planCloudSync({
      localRecord,
      remote,
      baseline: getCloudBaseline(localRecord.id),
      sameContent: remote ? sameCloudProjectContent(localRecord, remote.project) : false
    });

    if (plan.action === 'upload') {
      const created = await createCloudProject(localRecord);
      setCloudBaseline(localRecord.id, created.updatedAt);
      await refreshCloudProjects();
      return 'uploaded';
    }
    if (plan.action === 'current') {
      setCloudBaseline(localRecord.id, plan.baseline);
      await refreshCloudProjects();
      return 'current';
    }
    if (plan.action === 'conflict') {
      const conflict = new Error(plan.message);
      conflict.code = 'SYNC_CONFLICT';
      throw conflict;
    }

    const updated = await updateCloudProject(localRecord, plan.expectedUpdatedAt);
    setCloudBaseline(localRecord.id, updated.updatedAt);
    await refreshCloudProjects();
    return 'updated';
  };

  const syncCurrentProjectToCloud = async () => {
    setCloudBusy(true);
    setCloudError('');
    try {
      const localRecord = await getCurrentProjectRecord();
      setActiveProjectId(localRecord.id);
      setSelectedProjectId(localRecord.id);
      await refreshSavedProjects();
      const result = await syncOneProject(localRecord);
      setCloudSelectedProjectId(localRecord.id);
      await refreshCloudFiles(localRecord.id);
      setCloudNotice(result === 'uploaded' ? 'Project uploaded to your private Cloudflare workspace.'
        : result === 'updated' ? 'Local changes were safely synchronized to Cloudflare.'
        : 'This project is already synchronized with Cloudflare.');
      setCloudStatus('connected');
      setMessage('Cloud sync complete: ' + localRecord.name + '.');
    } catch (error) {
      setCloudError(error.message);
      setCloudNotice(error.message);
      if (error.code === 'AUTH_REQUIRED' || error.code === 'INVALID_ACCESS_TOKEN') { setCloudStatus('signed-out'); setOfflineAccess(false); rememberLastUser(null); enterWorkspace(null); }
      setMessage('Cloud sync stopped: ' + error.message);
    } finally {
      setCloudBusy(false);
    }
  };

  const syncAllLocalProjectsToCloud = async () => {
    setCloudBusy(true);
    setCloudError('');
    let uploaded = 0;
    let updated = 0;
    let current = 0;
    const conflicts = [];
    try {
      const localSummaries = await listProjects();
      for (const summary of localSummaries) {
        const localRecord = await getProject(summary.id);
        try {
          const result = await syncOneProject(localRecord);
          if (result === 'uploaded') uploaded += 1;
          else if (result === 'updated') updated += 1;
          else current += 1;
        } catch (error) {
          if (error.code === 'SYNC_CONFLICT') conflicts.push(localRecord.name);
          else throw error;
        }
      }
      await refreshCloudProjects();
      setCloudNotice(
        'Sync finished: ' + uploaded + ' uploaded, ' + updated + ' updated, ' + current +
        ' already current.' + (conflicts.length ? ' Conflicts need review: ' + conflicts.join(', ') + '.' : '')
      );
      if (conflicts.length) setCloudError('No cloud data was overwritten for: ' + conflicts.join(', ') + '.');
    } catch (error) {
      setCloudError(error.message);
      setCloudNotice(error.message);
    } finally {
      setCloudBusy(false);
    }
  };

  const pullSelectedCloudProject = async () => {
    const remote = cloudProjects.find(project => project.id === cloudSelectedProjectId);
    if (!remote) return;
    const localSummary = savedProjects.find(project => project.id === remote.id);
    if (localSummary && !window.confirm('Replace the local copy of "' + remote.name + '" with the cloud version? A backup is recommended first.')) return;
    setCloudBusy(true);
    try {
      // The list only carries summaries; fetch the full project being pulled.
      const full = await getCloudProject(remote.id);
      if (!full?.project) throw new Error('The cloud project could not be found.');
      const record = await saveProject(full.project);
      setCloudBaseline(record.id, full.updatedAt);
      setActiveProjectId(record.id);
      setProjectStatus('draft');
      setSelectedProjectId(record.id);
      setProjectName(record.name);
      setProjectStatus(record.status ?? 'in-progress');
      setUnit(record.unit);
      setCrs(record.crs);
      setCrsConfirmed(record.crsConfirmed);
      setPoints(record.points);
      replaceAnnotationState(record.annotations ?? []);
      setDrawingLayers(normalizeDrawingLayers(record.layers));
      setSheetText(Array.isArray(record.sheetText) ? record.sheetText : []); setSelectedSheetTextId('');
      setPlanDetails({ ...EMPTY_PLAN_DETAILS, ...(record.planDetails ?? {}) });
      setPageSize(record.pageSize ?? 'A4');
      setPlanScale(String(record.planScale ?? 500));
      setTemplateId(record.templateId ?? 'standard');
      setPlanTitle(record.planTitle ?? 'SURVEY PLAN');
      setScaleFactorNote(record.scaleFactorNote ?? '');
      setIncludeCoordinateSchedule(record.includeCoordinateSchedule !== false); setShowCoordinateGrid(record.showCoordinateGrid === true);
      setPlanOffsetXmm(String(record.planOffsetXmm ?? 0));
      setPlanOffsetYmm(String(record.planOffsetYmm ?? 0));
      await refreshSavedProjects();
      await refreshCloudFiles(record.id);
      setCloudNotice('Cloud project downloaded to this browser: ' + record.name + '.');
      setMessage('Opened cloud project: ' + record.name + '.');
    } catch (error) {
      setCloudError(error.message);
      setCloudNotice(error.message);
    } finally {
      setCloudBusy(false);
    }
  };

  const uploadCurrentBackupToCloud = async () => {
    setCloudBusy(true);
    setCloudError('');
    try {
      const localRecord = await getCurrentProjectRecord();
      setActiveProjectId(localRecord.id);
      await syncOneProject(localRecord);
      const json = serializeProjectBackup(localRecord);
      const safeName = (localRecord.name || 'survey-project').replace(/[^a-z0-9-_]+/gi, '-');
      const file = new File([json], safeName + '.surveydraft.json', { type: 'application/json' });
      await uploadCloudFile(localRecord.id, file);
      setCloudSelectedProjectId(localRecord.id);
      await refreshCloudFiles(localRecord.id);
      setCloudNotice('Project JSON backup uploaded to private Cloudflare storage.');
    } catch (error) {
      setCloudError(error.message);
      setCloudNotice(error.message);
    } finally {
      setCloudBusy(false);
    }
  };

  const uploadCurrentPdfToCloud = async () => {
    setCloudBusy(true);
    setCloudError('');
    try {
      if (!exportReady) {
        throw new Error(exportModel?.error ?? 'A valid plan layout that fits the selected sheet is required.');
      }
      const localRecord = await getCurrentProjectRecord();
      setActiveProjectId(localRecord.id);
      await syncOneProject(localRecord);
      const fonts = await loadPdfFonts();
      if (!confirmPdfTextLoss(exportModel, fonts)) throw new Error('Upload cancelled: some text cannot be printed exactly in the PDF font.');
      const bytes = buildSurveyPlanPdf(exportModel, { fonts: fonts ?? undefined });
      const safeName = (localRecord.name || 'survey-plan').replace(/[^a-z0-9-_]+/gi, '-');
      const file = new File([bytes], safeName + '-' + effectivePageSize.toLowerCase() + '-1-' + effectiveScale + '.pdf', { type: 'application/pdf' });
      await uploadCloudFile(localRecord.id, file);
      setCloudSelectedProjectId(localRecord.id);
      await refreshCloudFiles(localRecord.id);
      setCloudNotice('Draft PDF uploaded to private Cloudflare storage.');
    } catch (error) {
      setCloudError(error.message);
      setCloudNotice(error.message);
    } finally {
      setCloudBusy(false);
    }
  };

  const downloadSelectedCloudFile = async file => {
    try {
      const blob = await downloadCloudFile(cloudSelectedProjectId, file.id);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = file.file_name || 'survey-backup';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    } catch (error) {
      setCloudError(error.message);
    }
  };

  useEffect(() => {
    refreshCloudSession();
  }, []);

  useEffect(() => {
    if (cloudStatus !== 'connected' || !cloudSelectedProjectId) {
      setCloudFiles([]);
      return undefined;
    }
    let cancelled = false;
    listCloudFiles(cloudSelectedProjectId)
      .then(payload => {
        if (!cancelled) setCloudFiles(Array.isArray(payload.files) ? payload.files : []);
      })
      .catch(error => {
        if (!cancelled) setCloudError(error.message);
      });
    return () => { cancelled = true; };
  }, [cloudStatus, cloudSelectedProjectId]);

  useEffect(() => {
    // Wait for the sign-in check so one account's drafts are never listed under another.
    if (cloudStatus === 'checking') { setSavedProjects([]); return undefined; }
    let cancelled = false;
    listProjects()
      .then(projects => {
        if (cancelled) return;
        setSavedProjects(projects);
        setStorageAvailable(true);
      })
      .catch(error => {
        if (cancelled) return;
        setStorageAvailable(false);
        setMessage('Could not load saved projects: ' + error.message);
      });
    return () => { cancelled = true; };
  }, [workspaceKey, cloudStatus === 'checking']);

  const resetEditor = () => {
    setActiveProjectId(null); setSelectedProjectId(''); setProjectStatus('in-progress');
    setProjectName('Untitled survey project'); setPoints([]); replaceAnnotationState([]);
    setDrawingLayers(normalizeDrawingLayers()); setSheetText([]); setSelectedSheetTextId('');
    setPlanDetails({ ...EMPTY_PLAN_DETAILS });
    setPageSize('A4'); setPlanScale('500'); setTemplateId('cadastral'); setPlanTitle('SURVEY PLAN');
    setScaleFactorNote(''); setIncludeCoordinateSchedule(true); setShowCoordinateGrid(false); setPlanOffsetXmm('0'); setPlanOffsetYmm('0');
  };

  const startNewProject = async () => {
    if (activeProjectId || points.length || annotations.length || sheetText.length || projectName !== 'Untitled survey project') {
      try {
        await saveProject({ ...currentProjectInput(), id: activeProjectId ?? undefined, status: 'draft' });
        await refreshSavedProjects();
      } catch (error) { setMessage('Could not preserve the current project before starting a new one: ' + error.message); return; }
    }
    resetEditor();
    setMessage('New project started. The previous project was preserved as a draft.');
  };

  const saveCurrentProject = async () => {
    try {
      const record = await saveProject({
        id: activeProjectId ?? undefined,
        name: projectName,
        status: 'draft',
        unit,
        crs,
        crsConfirmed,
        points,
        annotations,
        planDetails, pageSize, planScale, templateId, planTitle, scaleFactorNote, includeCoordinateSchedule, showCoordinateGrid, planOffsetXmm, planOffsetYmm, layers: drawingLayers, sheetText
      });
      setActiveProjectId(record.id);
      setProjectStatus('draft');
      setSelectedProjectId(record.id);
      await refreshSavedProjects();
      setAutoSaveStatus('saved');
      setAutoSaveError('');
      setMessage('Project saved in this browser: ' + record.name + '.');
      return record;
    } catch (error) {
      setStorageAvailable(false);
      setAutoSaveStatus('error');
      setAutoSaveError(error.message);
      setMessage('Could not save project: ' + error.message);
    }
  };

  const openSelectedProject = async () => {
    if (!selectedProjectId) return;
    try {
      const record = await getProject(selectedProjectId);
      setActiveProjectId(record.id);
      setProjectName(record.name);
      setProjectStatus(record.status ?? 'in-progress');
      setUnit(record.unit);
      setCrs(record.crs);
      setCrsConfirmed(record.crsConfirmed);
      setPoints(record.points);
      replaceAnnotationState(record.annotations ?? []);
      setDrawingLayers(normalizeDrawingLayers(record.layers));
      setSheetText(Array.isArray(record.sheetText) ? record.sheetText : []); setSelectedSheetTextId('');
      setPlanDetails({ ...EMPTY_PLAN_DETAILS, ...(record.planDetails ?? {}) });
      setPageSize(record.pageSize ?? 'A4');
      setPlanScale(String(record.planScale ?? 500)); setTemplateId(record.templateId ?? 'standard'); setPlanTitle(record.planTitle ?? 'SURVEY PLAN'); setScaleFactorNote(record.scaleFactorNote ?? ''); setIncludeCoordinateSchedule(record.includeCoordinateSchedule !== false); setShowCoordinateGrid(record.showCoordinateGrid === true); setPlanOffsetXmm(String(record.planOffsetXmm ?? 0)); setPlanOffsetYmm(String(record.planOffsetYmm ?? 0));
      setMessage('Opened local project: ' + record.name + '.');
    } catch (error) {
      setMessage('Could not open project: ' + error.message);
    }
  };

  const removeSelectedProject = async () => {
    const id = selectedProjectId || activeProjectId;
    if (!id) return;
    const existing = savedProjects.find(project => project.id === id);
    if (!window.confirm('Delete the locally saved project "' + (existing?.name ?? projectName) + '"? This cannot be undone.')) return;
    try {
      await deleteProject(id);
      if (activeProjectId === id) setActiveProjectId(null);
      setSelectedProjectId('');
      await refreshSavedProjects();
      setMessage('Saved project deleted from this browser.');
    } catch (error) {
      setMessage('Could not delete project: ' + error.message);
    }
  };

  const downloadProjectBackup = () => {
    try {
      const json = serializeProjectBackup({
        id: activeProjectId ?? undefined,
        name: projectName,
        status: projectStatus,
        unit,
        crs,
        crsConfirmed,
        points,
        annotations,
        planDetails, pageSize, planScale, templateId, planTitle, scaleFactorNote, includeCoordinateSchedule, showCoordinateGrid, planOffsetXmm, planOffsetYmm, layers: drawingLayers, sheetText
      });
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = (projectName.trim() || 'survey-project').replace(/[^a-z0-9-_]+/gi, '-') + '.surveydraft.json';
      link.click();
      URL.revokeObjectURL(url);
      setMessage('Project backup exported as JSON.');
    } catch (error) {
      setMessage('Could not create backup: ' + error.message);
    }
  };

  const restoreProjectBackup = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const record = parseProjectBackup(await file.text());
      const existingLocal = savedProjects.find(project => project.id === record.id);
      if (existingLocal && !window.confirm('A saved project with this ID ("' + existingLocal.name + '", last saved ' + existingLocal.updatedAt + ') already exists in this browser. Restoring this backup will replace it, including any newer edits. Continue?')) {
        setMessage('Restore cancelled. The existing local project was not changed.');
        return;
      }
      const saved = await saveProject(record);
      setActiveProjectId(saved.id);
      setSelectedProjectId(saved.id);
      setProjectName(saved.name);
      setProjectStatus(saved.status ?? 'in-progress');
      setSheetText(Array.isArray(saved.sheetText) ? saved.sheetText : []); setSelectedSheetTextId('');
      setUnit(saved.unit);
      setCrs(saved.crs);
      setCrsConfirmed(saved.crsConfirmed);
      setPoints(saved.points);
      replaceAnnotationState(saved.annotations);
      setDrawingLayers(normalizeDrawingLayers(saved.layers));
      setPlanDetails({ ...EMPTY_PLAN_DETAILS, ...(saved.planDetails ?? {}) });
      setPageSize(saved.pageSize ?? 'A4');
      setPlanScale(String(saved.planScale ?? 500));
      setTemplateId(saved.templateId ?? 'standard');
      setPlanTitle(saved.planTitle ?? 'SURVEY PLAN');
      setScaleFactorNote(saved.scaleFactorNote ?? '');
      setIncludeCoordinateSchedule(saved.includeCoordinateSchedule !== false); setShowCoordinateGrid(saved.showCoordinateGrid === true);
      setPlanOffsetXmm(String(saved.planOffsetXmm ?? 0));
      setPlanOffsetYmm(String(saved.planOffsetYmm ?? 0));
      await refreshSavedProjects();
      setMessage('Project backup restored: ' + saved.name + '.');
    } catch (error) {
      setMessage('Could not restore backup: ' + error.message);
    } finally {
      event.target.value = '';
    }
  };

  const updatePlanDetail = (field, value) => setPlanDetails(current => ({ ...current, [field]: value }));

  useEffect(() => {
    if (!activeProjectId) {
      setAutoSaveStatus('not-saved');
      setAutoSaveError('');
      return undefined;
    }

    setAutoSaveStatus('pending');
    setAutoSaveError('');
    const timeoutId = window.setTimeout(async () => {
      setAutoSaveStatus('saving');
      try {
        await saveProject({
          id: activeProjectId,
          name: projectName,
          status: projectStatus,
          unit,
          crs,
          crsConfirmed,
          points,
          annotations,
          planDetails,
          pageSize,
          planScale,
          templateId,
          planTitle,
          scaleFactorNote,
          includeCoordinateSchedule,
          showCoordinateGrid,
          planOffsetXmm,
          planOffsetYmm,
          layers: drawingLayers,
          sheetText
        }, { interactive: false });
        setAutoSaveStatus('saved');
        setAutoSaveError('');
        setSavedProjects(await listProjects());
        setStorageAvailable(true);
      } catch (error) {
        setAutoSaveStatus('error');
        setAutoSaveError(error.message);
        if (error.code !== 'STALE_LOCAL_PROJECT') setStorageAvailable(false);
      }
    }, 800);

    return () => window.clearTimeout(timeoutId);
  }, [
    activeProjectId, projectName, unit, crs, crsConfirmed, points, annotations,
    planDetails, pageSize, planScale, templateId, planTitle, scaleFactorNote,
    includeCoordinateSchedule, showCoordinateGrid, planOffsetXmm, planOffsetYmm, drawingLayers, sheetText, projectStatus
  ]);

  const sheetTextSvgPoint = event => {
    const svg = event.currentTarget.querySelector('svg');
    if (!svg) return null;
    try {
      const matrix = svg.getScreenCTM?.();
      if (!matrix || !svg.createSVGPoint) return null;
      const point = svg.createSVGPoint();
      point.x = event.clientX; point.y = event.clientY;
      return point.matrixTransform(matrix.inverse());
    } catch { return null; }
  };

  const startSheetTextDrag = event => {
    const target = event.target.closest?.('[data-sheet-text-id]');
    const id = target?.getAttribute('data-sheet-text-id');
    const item = sheetText.find(entry => entry.id === id);
    if (!item || item.locked || event.button !== 0) return;
    const point = sheetTextSvgPoint(event);
    if (!point) return;
    event.preventDefault();
    sheetTextDragRef.current = { id, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setSelectedSheetTextId(id);
  };

  const moveSheetTextDrag = event => {
    const drag = sheetTextDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = sheetTextSvgPoint(event);
    if (!point || !planModel) return;
    const xMm = Math.max(0, Math.min(planModel.page.width, point.x));
    const yMm = Math.max(0, Math.min(planModel.page.height, planModel.page.height - point.y));
    setSheetText(current => current.map(item => item.id === drag.id ? { ...item, xMm, yMm } : item));
  };

  const endSheetTextDrag = event => {
    const drag = sheetTextDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    sheetTextDragRef.current = null;
    try { if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); } catch {}
  };

  // A new sheet gets the best-fitting standard scale and a centred drawing; the person can still
  // pick a fixed scale or shift the drawing afterwards.
  const changePaperSize = value => {
    setPageSize(value);
    setPlanScale('auto');
    setPlanOffsetXmm('0');
    setPlanOffsetYmm('0');
    setMessage('Paper size changed to ' + value.replace('-landscape', ' landscape') + '. The plot scale was set to Auto fit and the drawing was centred.');
  };

  const exportMenu = useRef(null);
  const closeExportMenu = () => { if (exportMenu.current) exportMenu.current.open = false; };
  useEffect(() => {
    const onPointerDown = event => {
      if (exportMenu.current?.open && !exportMenu.current.contains(event.target)) exportMenu.current.open = false;
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const saveTextFile = (text, mime, extension, label) => {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = (projectName.trim() || 'survey-plan').replace(/[^a-z0-9-_]+/gi, '-') + '.' + extension;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    setMessage(label);
  };

  const downloadDxf = () => {
    try {
      if (!summary) throw new Error('Valid parcel coordinates are required.');
      const dxf = buildDxf({ points, annotations, layers: drawingLayers, unit, scale: Number(effectiveScale), crs, crsConfirmed, projectName });
      saveTextFile(dxf, 'application/dxf', 'dxf', 'DXF exported (AutoCAD R12, 1:1 model space in ' + unit + ', grid coordinates). Open it in AutoCAD, BricsCAD, LibreCAD or QGIS and check scale and units before use. To get a DWG, use Save As and choose DWG. Draft, not a certified plan.');
    } catch (error) {
      setMessage('DXF export blocked: ' + error.message);
    }
  };

  const downloadKml = () => {
    try {
      if (!summary) throw new Error('Valid parcel coordinates are required.');
      if (!crsConfirmed) throw new Error('Confirm the coordinate reference in the project bar first. KML positions depend on it.');
      const accepted = window.confirm('KML positions are calculated by treating your Eastings/Northings as WGS 84 / ' + crs + '.\n\nNo datum shift is applied. If your coordinates are on another datum (for example Minna), the KML will be placed in the wrong location on the ground.\n\nExport the KML anyway?');
      if (!accepted) { setMessage('KML export cancelled.'); return; }
      const kml = buildKml({ points, annotations, layers: drawingLayers, unit, crs, projectName });
      saveTextFile(kml, 'application/vnd.google-earth.kml+xml', 'kml', 'KML exported assuming WGS 84 / ' + crs + ' with no datum shift. Verify the location in Google Earth before relying on it. Draft, not a certified plan.');
    } catch (error) {
      setMessage('KML export blocked: ' + error.message);
    }
  };

  const downloadPlanPdf = async () => {
    try {
      if (!exportModel || exportModel.error) throw new Error(exportModel?.error ?? 'Valid parcel coordinates are required.');
      const fonts = await loadPdfFonts();
      if (!confirmPdfTextLoss(exportModel, fonts)) { setMessage('PDF export cancelled. Edit the text that cannot be printed exactly, then export again.'); return; }
      const bytes = buildSurveyPlanPdf(exportModel, { fonts: fonts ?? undefined });
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = (projectName.trim() || 'survey-plan').replace(/[^a-z0-9-_]+/gi, '-') + '-' + effectivePageSize.toLowerCase() + '-1-' + effectiveScale + '.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setMessage('Vector PDF exported at 1:' + effectiveScale + ' on ' + effectivePageSize.replace('-landscape', ' landscape') + (scaleNotice ? ' (' + scaleNotice.replace(/\.$/, '') + ')' : '') + '. Verify the PDF print dialog uses 100% / actual size and does not apply fit-to-page.');
    } catch (error) {
      setMessage('PDF export blocked: ' + error.message);
    }
  };

  const placementKind = lineCategory === 'text-label' ? 'label' : lineCategory.startsWith('polyline-') ? 'polyline' : 'line';
  const isBlank = value => String(value ?? '').trim() === '';

  const currentDrawingCoordinates = () => [
    ...(summary?.points ?? []),
    ...getDrawingCoordinates(annotationsRef.current)
  ];

  // Builds a drawing object from explicit points (click-placed or auto-placed).
  const buildDrawingObject = pts => {
    if (placementKind === 'label') {
      return createTextAnnotation({ label: lineLabel, anchor: pts[0], layerId: annotationLayerId, textSizeMm: labelTextSize, rotationDeg: labelRotation });
    }
    if (placementKind === 'polyline') {
      const category = lineCategory === 'polyline-road' ? 'road'
        : lineCategory === 'polyline-boundary' ? 'adjoining-boundary' : 'reference-line';
      return createPolylineAnnotation({
        category, label: lineLabel, lineStyle, layerId: annotationLayerId, vertices: pts
      });
    }
    return createLineAnnotation({
      category: lineCategory, label: lineLabel, lineStyle, layerId: annotationLayerId, start: pts[0], end: pts[1]
    });
  };

  const commitDrawingObject = (pts, how) => {
    try {
      const selectedLayer = drawingLayers.find(layer => layer.id === annotationLayerId);
      if (!selectedLayer || selectedLayer.locked) throw new Error('The selected drawing layer is locked. Unlock it or select another layer.');
      if (placementKind === 'label' && isBlank(lineLabel)) throw new Error('Enter the text to place first.');
      const object = buildDrawingObject(pts);
      setAnnotationsWithHistory(current => [...current, object]);
      setAnnotationErrors([]);
      setDirectEditEnabled(true);
      setMessage('Drawing object ' + how + ' on ' + selectedLayer.name + '. Drag it on the drawing to reposition.');
      return true;
    } catch (error) {
      setAnnotationErrors([error.message]);
      return false;
    }
  };

  const cancelPlacement = () => {
    setPlacing(false);
    setPendingPoints([]);
  };

  const startPlacement = () => {
    setAnnotationErrors([]);
    setPendingPoints([]);
    setPlacing(true);
  };

  const placeDrawingPoint = coordinate => {
    const next = [...pendingPoints, coordinate];
    if (placementKind === 'label' || (placementKind === 'line' && next.length === 2)) {
      if (commitDrawingObject(next, 'placed')) cancelPlacement();
      else setPendingPoints(placementKind === 'line' ? next.slice(0, 1) : []);
      return;
    }
    setPendingPoints(next);
  };

  const finishPolylinePlacement = () => {
    if (commitDrawingObject(pendingPoints, 'placed')) cancelPlacement();
  };

  // Form submit: uses typed coordinates when given, otherwise auto-places the object
  // at the centre of the drawing so it can simply be dragged into position.
  const addDrawingObject = event => {
    event.preventDefault();
    let pts;
    try {
      if (placementKind === 'polyline') {
        pts = isBlank(polylineCoordinates) ? defaultDrawingPlacement('polyline', currentDrawingCoordinates())
          : parseDrawingVertices(polylineCoordinates);
      } else {
        const typed = placementKind === 'label'
          ? [startEasting, startNorthing] : [startEasting, startNorthing, endEasting, endNorthing];
        if (typed.every(isBlank)) pts = defaultDrawingPlacement(placementKind, currentDrawingCoordinates());
        else pts = placementKind === 'label'
          ? [{ easting: startEasting, northing: startNorthing }]
          : [{ easting: startEasting, northing: startNorthing }, { easting: endEasting, northing: endNorthing }];
      }
    } catch (error) {
      setAnnotationErrors([error.message]);
      return;
    }
    commitDrawingObject(pts, typedOrAuto(pts));
  };
  const typedOrAuto = () => [startEasting, startNorthing, endEasting, endNorthing, polylineCoordinates].every(isBlank) ? 'added at the centre of the drawing' : 'added';

  const rotateAnnotation = (id, degrees) => {
    const existing = annotationsRef.current.find(item => item.id === id);
    if (!existing || existing.kind !== 'label' || isDrawingObjectLocked(existing, drawingLayers)) return;
    const rotationDeg = normalizeRotationDeg(degrees);
    if (rotationDeg === normalizeRotationDeg(existing.rotationDeg)) return;
    setAnnotationsWithHistory(current => current.map(item => item.id === id ? { ...item, rotationDeg } : item));
  };

  const translateAnnotation = (id, deltaEasting, deltaNorthing) => {
    const existing = annotationsRef.current.find(item => item.id === id);
    if (!existing || isDrawingObjectLocked(existing, drawingLayers)) return;
    setAnnotationsWithHistory(current => current.map(item =>
      item.id === id ? translateDrawingObject(item, deltaEasting, deltaNorthing) : item
    ));
  };

  const updateAnnotation = (id, field, value) => {
    const existing = annotationsRef.current.find(item => item.id === id);
    if (existing && isDrawingObjectLocked(existing, drawingLayers)) {
      setAnnotationErrors(['This object belongs to a locked layer. Unlock the layer before editing it.']);
      return;
    }
    try {
      const parsedVertices = field === 'vertices' ? parseDrawingVertices(value) : null;
      const parsedFormat = field === 'textSizeMm' ? normalizeTextSizeMm(value) : field === 'rotationDeg' ? normalizeRotationDeg(value) : null;
      if (field === 'layerId') {
        const targetLayer = drawingLayers.find(layer => layer.id === value);
        if (!targetLayer || targetLayer.locked) throw new Error('Choose an existing unlocked layer.');
      }
      setAnnotationsWithHistory(current => current.map(item => {
        if (item.id !== id) return item;
        if (field === 'label') return { ...item, label: value };
        if (field === 'textSizeMm') return { ...item, textSizeMm: parsedFormat };
        if (field === 'rotationDeg') return { ...item, rotationDeg: parsedFormat };
        if (field === 'layerId') return { ...item, layerId: value };
        if (field === 'vertices') return { ...item, vertices: parsedVertices };
        const [part, coordinate] = field.split('.');
        return { ...item, [part]: { ...item[part], [coordinate]: value === '' ? '' : Number(value) } };
      }));
      setAnnotationErrors([]);
    } catch (error) {
      setAnnotationErrors([error.message]);
    }
  };

  const removeAnnotation = id => {
    const existing = annotationsRef.current.find(item => item.id === id);
    if (existing && isDrawingObjectLocked(existing, drawingLayers)) {
      setAnnotationErrors(['This object belongs to a locked layer. Unlock the layer before deleting it.']);
      return;
    }
    setAnnotationsWithHistory(current => current.filter(item => item.id !== id));
  };

  const moveAnnotationVertex = (id, vertexIndex, coordinate) => {
    const existing = annotationsRef.current.find(item => item.id === id);
    if (!existing || isDrawingObjectLocked(existing, drawingLayers)) return;
    const easting = Number(coordinate?.easting);
    const northing = Number(coordinate?.northing);
    if (!Number.isFinite(easting) || !Number.isFinite(northing)) return;
    const activePoint = existing.kind === 'label' ? existing.anchor
      : existing.kind === 'line' ? (vertexIndex === 0 ? existing.start : existing.end)
      : existing.kind === 'polyline' ? existing.vertices[vertexIndex] : null;
    if (activePoint && easting === Number(activePoint.easting) && northing === Number(activePoint.northing)) return;
    if (existing.kind === 'line') {
      if (![0, 1].includes(vertexIndex)) return;
      const other = vertexIndex === 0 ? existing.end : existing.start;
      if (easting === Number(other.easting) && northing === Number(other.northing)) return;
    }
    if (existing.kind === 'polyline') {
      if (!Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= existing.vertices.length) return;
      const previous = existing.vertices[vertexIndex - 1];
      const next = existing.vertices[vertexIndex + 1];
      const duplicatesAdjacent = [previous, next].filter(Boolean).some(point =>
        easting === Number(point.easting) && northing === Number(point.northing)
      );
      if (duplicatesAdjacent) return;
    }
    setAnnotationsWithHistory(current => current.map(item => {
      if (item.id !== id) return item;
      if (item.kind === 'label') return { ...item, anchor: { easting, northing } };
      if (item.kind === 'line') {
        const field = vertexIndex === 0 ? 'start' : 'end';
        return { ...item, [field]: { easting, northing } };
      }
      if (item.kind === 'polyline') {
        return {
          ...item,
          vertices: item.vertices.map((point, index) =>
            index === vertexIndex ? { easting, northing } : point
          )
        };
      }
      return item;
    }), { recordHistory: false });
  };

  const toggleDrawingLayer = (id, field, value) => {
    if (!['visible', 'locked'].includes(field)) return;
    setDrawingLayers(current => current.map(layer => layer.id === id ? { ...layer, [field]: value } : layer));
  };

  const addCustomDrawingLayer = event => {
    event.preventDefault();
    try {
      const layer = createCustomDrawingLayer(newLayerName, newLayerColor, drawingLayers);
      setDrawingLayers(current => normalizeDrawingLayers([...current, layer]));
      setAnnotationLayerId(layer.id);
      setNewLayerName('');
      setAnnotationErrors([]);
      setMessage('Custom drawing layer "' + layer.name + '" added.');
    } catch (error) {
      setAnnotationErrors([error.message]);
    }
  };

  const updateCustomDrawingLayer = (id, field, value) => {
    const existing = drawingLayers.find(layer => layer.id === id);
    if (!existing || !id.startsWith('custom-layer-')) return;
    try {
      if (field === 'name') {
        const name = String(value ?? '').trim().slice(0, 48);
        if (!name) throw new TypeError('A custom layer name cannot be blank.');
        if (drawingLayers.some(layer => layer.id !== id && layer.name.toLowerCase() === name.toLowerCase())) {
          throw new RangeError('A drawing layer with this name already exists.');
        }
        setDrawingLayers(current => current.map(layer => layer.id === id ? { ...layer, name } : layer));
      } else if (field === 'color') {
        if (!/^#[0-9a-f]{6}$/i.test(String(value))) throw new TypeError('Choose a valid layer colour.');
        setDrawingLayers(current => current.map(layer => layer.id === id ? { ...layer, color: value.toLowerCase() } : layer));
      }
      setAnnotationErrors([]);
    } catch (error) {
      setAnnotationErrors([error.message]);
    }
  };

  const removeCustomDrawingLayer = id => {
    const existing = drawingLayers.find(layer => layer.id === id);
    if (!existing || !id.startsWith('custom-layer-')) {
      setAnnotationErrors(['Built-in drawing layers cannot be deleted.']);
      return;
    }
    if (existing.locked) {
      setAnnotationErrors(['Unlock this layer before deleting it.']);
      return;
    }
    if (annotations.some(annotation => getAnnotationLayerId(annotation, drawingLayers) === id)) {
      setAnnotationErrors(['Move or remove the objects in this layer before deleting it.']);
      return;
    }
    setDrawingLayers(current => current.filter(layer => layer.id !== id));
    if (annotationLayerId === id) setAnnotationLayerId('roads');
    setMessage('Custom drawing layer deleted.');
  };

  const summaryTitle = activeTab === 'traverse' ? 'Traverse computation'
    : activeTab === 'details' ? 'Segment report'
    : activeTab === 'drawing' ? 'Drawing editor'
    : activeTab === 'projects' ? 'Saved projects'
    : activeTab === 'cloud' ? 'Cloud sync & storage'
    : activeTab === 'plan' ? 'Survey plan layout'
    : 'Parcel plotting studio';

  // The workspace is for registered users only: nothing renders until a session is verified.
  // Offline, the last verified account on this device may continue with its own local drafts.
  if (cloudStatus === 'checking') {
    return <div className="auth-loading" role="status">Checking your sign-in…</div>;
  }
  if (cloudStatus !== 'connected' && !offlineAccess) {
    return <WelcomeScreen status={cloudStatus} error={cloudStatus === 'error' ? cloudError : ''} onSignedIn={refreshCloudSession} installInfo={installInfo} onInstall={installApp} />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">⌖</div>
          <div><strong>SurveyDraft <span>NG</span></strong><small>Coordinate drafting workspace</small></div>
        </div>
        <div className="nav-caption">WORKSPACE</div>
        <button className={'nav-item ' + (activeTab === 'parcel' ? 'active' : '')} onClick={() => setActiveTab('parcel')}>⌖ <span>Parcel plotting</span></button>
        <button className={'nav-item ' + (activeTab === 'traverse' ? 'active' : '')} onClick={() => setActiveTab('traverse')}>∠ <span>Traverse computation</span></button>
        <button className={'nav-item ' + (activeTab === 'drawing' ? 'active' : '')} onClick={() => setActiveTab('drawing')}>✎ <span>Drawing editor</span></button>
        <button className={'nav-item ' + (activeTab === 'details' ? 'active' : '')} onClick={() => setActiveTab('details')}>▤ <span>Segment report</span></button>
        <button className={'nav-item ' + (activeTab === 'plan' ? 'active' : '')} onClick={() => setActiveTab('plan')}>▧ <span>Plan layout</span></button>
        <button className={'nav-item ' + (activeTab === 'projects' ? 'active' : '')} onClick={() => setActiveTab('projects')}>▣ <span>Saved projects</span></button>
        <button className={'nav-item ' + (activeTab === 'cloud' ? 'active' : '')} onClick={() => setActiveTab('cloud')}>☁ <span>Cloud sync</span></button>
        <div className="sidebar-bottom">
          {installInfo && (installInfo.kind === 'prompt'
            ? <button type="button" className="install-button" onClick={installApp}>⤓ {installInfo.text}</button>
            : <small className="install-hint">{installInfo.text}</small>)}
          <div className="local-status"><span className={'status-dot ' + (cloudStatus === 'connected' ? 'online' : '')} /> {cloudStatus === 'connected' ? 'Signed in' : 'Browser draft session'} <small>{cloudStatus === 'connected' ? (cloudUser?.email ?? 'Signed in') : 'Cloud sync status: ' + cloudStatus}</small></div>
          <button type="button" className="sidebar-link" onClick={() => { setTourOpen(true); }}>? Take the tour</button>
          <div className="sidebar-legal">
            <button type="button" className="sidebar-link" onClick={() => setLegalDoc('privacy')}>Privacy</button>
            <button type="button" className="sidebar-link" onClick={() => setLegalDoc('terms')}>Terms</button>
          </div>
          <div className="sidebar-foot">SurveyDraft NG · by Peakson Survey Solution</div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <div className="breadcrumb">Workspace / <strong>{projectName}</strong></div>
            <h1>{summaryTitle}</h1>
          </div>
          <div className="top-actions">
            {activeTab === 'drawing' && <>
              <button type="button" className="button secondary" aria-label="Undo drawing edit" title="Undo last drawing change (Ctrl/Cmd+Z)" onClick={undoAnnotationEdit} disabled={!annotationHistory.canUndo}>Undo</button>
              <button type="button" className="button secondary" aria-label="Redo drawing edit" title="Redo drawing change (Ctrl/Cmd+Shift+Z)" onClick={redoAnnotationEdit} disabled={!annotationHistory.canRedo}>Redo</button>
            </>}
            <button className="button secondary" onClick={saveCurrentProject} disabled={!storageAvailable}>Save locally</button>
            <button className="button secondary" onClick={() => backupInput.current?.click()}>Restore backup</button>
            <input ref={backupInput} type="file" accept=".json,.surveydraft.json" hidden onChange={restoreProjectBackup} />
            <button className="button secondary" onClick={downloadProjectBackup}>Export backup</button>
            <details className="export-menu" ref={exportMenu}>
              <summary className="button primary">Export ▾</summary>
              <div className="export-panel">
                <section>
                  <strong>Vector PDF <small>survey-plan draft</small></strong>
                  <label>Paper size<select value={pageSize} onChange={event => changePaperSize(event.target.value)}>{Object.entries(SURVEY_PAGE_SIZES_MM).map(([key, size]) => <option key={key} value={key}>{key.replace('-landscape', '')} {key.endsWith('-landscape') ? 'landscape' : 'portrait'} · {size.width} × {size.height} mm</option>)}</select></label>
                  <label>Plot scale<select value={planScale} onChange={event => setPlanScale(event.target.value)}><option value="auto">Auto fit (best scale)</option>{PLOT_SCALE_OPTIONS.map(value => <option key={value} value={value}>1:{value}</option>)}</select></label>
                  {scaleNotice && <small className={exportModel?.noFit ? 'export-warning' : 'export-note'}>{scaleNotice}</small>}
                  {planModel?.error && <small className="export-warning">{planModel.error}</small>}
                  <button type="button" className="button primary" onClick={() => { closeExportMenu(); downloadPlanPdf(); }} disabled={!exportReady}>Download vector PDF</button>
                  <small>More PDF options (title block, template, sheet text, offsets) are in Plan layout.</small>
                </section>
                <section>
                  <strong>AutoCAD DXF for DWG <small>R12, 1:1 in {unit}</small></strong>
                  <button type="button" className="button secondary" onClick={() => { closeExportMenu(); downloadDxf(); }} disabled={!summary}>Download DXF (for AutoCAD)</button>
                  <small>Opens in AutoCAD, BricsCAD, Civil 3D and QGIS. In AutoCAD use Save As, then choose DWG. Layers, units and text sizes are set for you.</small>
                </section>
                <section>
                  <strong>Google Earth KML <small>WGS 84 UTM only</small></strong>
                  <button type="button" className="button secondary" onClick={() => { closeExportMenu(); downloadKml(); }} disabled={!summary}>Download KML</button>
                  <small>Needs a UTM zone as the CRS, confirmed. No datum shift is applied.</small>
                </section>
              </div>
            </details>
          </div>
        </header>

        <section className="project-bar">
          <label>Project name<input value={projectName} onChange={event => setProjectName(event.target.value)} /></label>
          <label>Coordinate unit<select value={unit} onChange={event => setUnit(event.target.value)}><option value="m">Metres (m)</option><option value="ft">International feet (ft)</option><option value="usft">US survey feet (usft)</option></select></label>
          <label>Declared coordinate reference<select value={crs} onChange={event => { setCrs(event.target.value); setCrsConfirmed(false); }}><option>UTM Zone 31N</option><option>UTM Zone 32N</option><option>Local grid / other</option><option>Unknown — not confirmed</option></select></label>
          <label className="confirm-crs"><input type="checkbox" checked={crsConfirmed} onChange={event => setCrsConfirmed(event.target.checked)} /> I confirm this CRS selection is from the field/job records</label>
        </section>
        <section className="saved-project-strip">
          <div>
            <strong>Local project storage</strong>
            <small>{storageAvailable ? 'Projects are saved locally first. Use the Cloud Sync workspace to copy them to your private Cloudflare account.' : 'Browser storage is unavailable in this context.'}</small>
            <small className={'auto-save-note ' + autoSaveStatus} role="status" title={autoSaveError}>
              {!activeProjectId ? 'Save this project once to enable automatic saving.' :
                autoSaveStatus === 'pending' ? 'Changes detected · auto-save in progress…' :
                autoSaveStatus === 'saving' ? 'Saving changes…' :
                autoSaveStatus === 'saved' ? 'All changes saved on this device.' :
                autoSaveStatus === 'error' ? 'Auto-save failed · ' + autoSaveError :
                'Automatic saving is enabled.'}
            </small>
          </div>
          <div className="saved-project-controls">
            <select value={selectedProjectId} onChange={event => setSelectedProjectId(event.target.value)} aria-label="Select a saved survey project">
              <option value="">Choose saved project…</option>
              {savedProjects.map(project => <option key={project.id} value={project.id}>{project.name} · {project.pointCount} pts</option>)}
            </select>
            <button className="button secondary" onClick={openSelectedProject} disabled={!selectedProjectId}>Open</button>
            <button className="button danger" onClick={removeSelectedProject} disabled={!selectedProjectId && !activeProjectId}>Delete</button>
          </div>
        </section>

        {message && <div className="message" role="status">{message}<button onClick={() => setMessage('')} aria-label="Dismiss message">×</button></div>}
        {!crsConfirmed && <div className="warning-banner">Coordinate reference is not confirmed. The app will not transform coordinates; confirm the CRS from the survey records before treating plotted results as job outputs.</div>}
        {importErrors.length > 0 && <div className="warning-list">{importErrors.map((error, index) => <div key={index}>• {error}</div>)}</div>}

        {activeTab === 'parcel' && (
          <>
            <section className="metrics">
              <Metric label="Polygon area" value={summary ? fmt(summary.area, 3) : '—'} unit={summary?.areaUnit ?? (unit === 'm' ? 'm²' : unit === 'usft' ? 'US ft²' : 'ft²')} note="Planar coordinate area" />
              <Metric label="Perimeter" value={summary ? fmt(summary.perimeter, 3) : '—'} unit={unit} note="Closed boundary length" />
              <Metric label="Boundary points" value={String(summary?.points.length ?? points.length)} unit="vertices" note="In entered sequence" />
              <Metric label="Segments" value={String(segments.length)} unit="edges" note="Last point returns to first" />
            </section>
            <section className="workspace-grid">
              <div className="panel drawing-panel">
                <div className="panel-heading"><div><strong>Parcel drawing</strong><small>Coordinate-space preview · equal axis scale</small></div><span className="live-pill">● Live calculation</span></div>
                <div className="plot-wrap"><Plot points={points} result={summary} annotations={visibleAnnotations} layers={drawingLayers} /></div>
                <div className="plot-footer"><span>North arrow indicates grid north only</span><span>{annotations.length} drawing annotations</span></div>
              </div>
              <div className="panel input-panel">
                <div className="panel-heading"><div><strong>Coordinate points</strong><small>Point order is preserved</small></div></div>
                <div className="input-actions">
                  <button className="button secondary" onClick={() => fileInput.current?.click()}>Import CSV or Excel</button>
                  <input ref={fileInput} type="file" accept=".csv,.txt,.xls,.xlsx" hidden onChange={importFile} />
                  <button className="button primary" onClick={addPoint}>+ Add point</button>
                </div>
                <div className="coordinate-table-wrap">
                  <table className="coordinate-table">
                    <thead><tr><th>Point</th><th>Easting</th><th>Northing</th><th>Beacon</th><th></th></tr></thead>
                    <tbody>
                      {points.map((point, index) => (
                        <tr key={index}>
                          <td><input aria-label={'Point identifier row ' + (index + 1)} value={point.id} onChange={event => updatePoint(index, 'id', event.target.value)} /></td>
                          <td><input aria-label={'Easting row ' + (index + 1)} type="number" value={point.easting} onChange={event => updatePoint(index, 'easting', event.target.value)} /></td>
                          <td><input aria-label={'Northing row ' + (index + 1)} type="number" value={point.northing} onChange={event => updatePoint(index, 'northing', event.target.value)} /></td>
                          <td><input aria-label={'Beacon row ' + (index + 1)} value={point.beaconId ?? ''} onChange={event => updatePoint(index, 'beaconId', event.target.value)} placeholder="Optional" /></td>
                          <td><button className="icon-button" aria-label={'Delete point ' + point.id} onClick={() => setPoints(current => current.filter((_, i) => i !== index))}>×</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="table-foot">{points.length} rows · CSV or Excel (.xls, .xlsx) columns: Point, Easting, Northing, Beacon (optional)</div>
              </div>
            </section>
            <section className="panel validation-panel">
              <div className="panel-heading"><div><strong>Input validation</strong><small>Checks are separate from professional survey verification</small></div><span className={validation.valid ? 'validation-good' : 'validation-bad'}>{validation.valid ? 'Input checks passed' : 'Action required'}</span></div>
              {validation.errors.length === 0 ? <p className="success-text">No basic coordinate input errors detected.</p> : validation.errors.map((error, index) => <p className="error-text" key={index}>{error}</p>)}
              {validation.warnings.map((warning, index) => <p className="warning-text" key={index}>{warning}</p>)}
              {summary && <p className="subtle-text">Polygon orientation: {summary.orientation}. Area is calculated in the selected coordinate units and is not a ground-area or legal-boundary certification.</p>}
            </section>
          </>
        )}


        {activeTab === 'drawing' && (
          <>
            <section className="panel drawing-layers-panel">
              <div className="panel-heading"><div><strong>Drawing layers</strong><small>Hide features or lock a layer to protect its objects from editing</small></div><span className="live-pill">{visibleAnnotations.length} visible</span></div>
              <div className="drawing-layer-list">{drawingLayers.map(layer => {
                const isCustom = layer.id.startsWith('custom-layer-');
                return <div className="drawing-layer-row" key={layer.id}>
                  <div className="drawing-layer-name">
                    {isCustom
                      ? <input aria-label={'Rename layer ' + layer.name} value={layer.name} onChange={event => updateCustomDrawingLayer(layer.id, 'name', event.target.value)} />
                      : <strong>{layer.name}</strong>}
                    <small>{layerCounts[layer.id] ?? 0} objects</small>
                  </div>
                  {isCustom && <input type="color" aria-label={'Colour for layer ' + layer.name} value={layer.color || '#526d7a'} onChange={event => updateCustomDrawingLayer(layer.id, 'color', event.target.value)} />}
                  <label><input type="checkbox" checked={layer.visible} onChange={event => toggleDrawingLayer(layer.id, 'visible', event.target.checked)} /> Visible</label>
                  <label><input type="checkbox" checked={layer.locked} onChange={event => toggleDrawingLayer(layer.id, 'locked', event.target.checked)} /> Locked</label>
                  {isCustom && <button type="button" className="icon-button" aria-label={'Delete layer ' + layer.name} onClick={() => removeCustomDrawingLayer(layer.id)}>×</button>}
                </div>;
              })}</div>
              <form className="custom-layer-form" onSubmit={addCustomDrawingLayer}>
                <label>New custom layer<input value={newLayerName} onChange={event => setNewLayerName(event.target.value)} maxLength="48" placeholder="e.g. Drainage, utilities, fence" required /></label>
                <label>Layer colour<input type="color" value={newLayerColor} onChange={event => setNewLayerColor(event.target.value)} /></label>
                <button className="button secondary" type="submit">Add layer</button>
              </form>
            </section>
            <section className="workspace-grid drawing-editor-grid">
              <div className="panel drawing-panel">
                <div className="panel-heading"><div><strong>Coordinate-anchored drawing</strong><small>Contextual geometry is editable independently of parcel field coordinates</small></div><button type="button" className={directEditEnabled ? 'button primary' : 'button secondary'} aria-pressed={directEditEnabled} onClick={() => setDirectEditEnabled(value => !value)}>{directEditEnabled ? 'Finish feature editing' : 'Enable feature editing'}</button><span className="live-pill">{validAnnotationCount} valid objects</span></div>
                <div className="plot-wrap"><Plot points={points} result={summary} annotations={visibleAnnotations} layers={drawingLayers} parcelEditable={directEditEnabled && !placing} selectedParcelIndex={selectedParcelIndex} onParcelSelect={setSelectedParcelIndex} onParcelPointMove={moveParcelPoint} onParcelEditStart={beginParcelEdit} onParcelEditEnd={endParcelEdit} editable={directEditEnabled} placement={placing ? { kind: placementKind, pending: pendingPoints } : null} onPlacePoint={placeDrawingPoint} onAnnotationTranslate={translateAnnotation} onAnnotationRotate={rotateAnnotation} onAnnotationMove={moveAnnotationVertex} onAnnotationEditStart={beginAnnotationEdit} onAnnotationEditEnd={endAnnotationEdit} /></div>
                {summary && directEditEnabled && (() => {
                  const n = summary.points.length;
                  const index = selectedParcelIndex !== null && selectedParcelIndex < n ? selectedParcelIndex : null;
                  const angles = interiorAngles(summary);
                  return <div className="parcel-edit-panel">
                    <div className="parcel-edit-head">
                      <strong>{index === null ? 'Parcel corners' : 'Point P' + summary.points[index].id}</strong>
                      <span>{index === null ? 'Click a corner on the drawing, then drag it, or use the arrow keys. Distances, bearings, angles, area and the tables update as you move.' : 'Interior angle ' + formatDms(angles[index], 1).text}</span>
                      <button type="button" className="button secondary" disabled={!parcelUndoCount} onClick={undoParcelEdit}>Undo point move{parcelUndoCount ? ' (' + parcelUndoCount + ')' : ''}</button>
                    </div>
                    {index !== null && <div className="parcel-edit-grid">
                      <label>Easting<input key={'e' + index + summary.points[index].easting} type="number" step="any" defaultValue={summary.points[index].easting} onBlur={event => setParcelCoordinate(index, 'easting', event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></label>
                      <label>Northing<input key={'n' + index + summary.points[index].northing} type="number" step="any" defaultValue={summary.points[index].northing} onBlur={event => setParcelCoordinate(index, 'northing', event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></label>
                      <LegEditor key={'in' + index} title={'Incoming leg P' + summary.segments[(index + n - 1) % n].fromId + ' → P' + summary.points[index].id} segment={summary.segments[(index + n - 1) % n]} unit={unit}
                        onCommit={(azimuth, distance) => setParcelLeg((index + n - 1) % n, azimuth, distance)} />
                      <LegEditor key={'out' + index} title={'Outgoing leg P' + summary.points[index].id + ' → P' + summary.segments[index].toId} segment={summary.segments[index]} unit={unit}
                        onCommit={(azimuth, distance) => setParcelLeg(index, azimuth, distance)} />
                    </div>}
                    {index !== null && <small className="subtle-text">Editing a leg's distance or azimuth keeps its start corner and moves its end corner.</small>}
                    {parcelMoveNotice && <p className="error-text">{parcelMoveNotice}</p>}
                  </div>;
                })()}
                <div className="plot-footer"><span>Linework is illustrative/contextual unless independently surveyed</span><span>Undo/redo covers drawing objects · Ctrl/Cmd+Z · parcel corners have their own Undo point move</span></div>
              </div>
              <div className="panel annotation-form-panel">
                <div className="panel-heading"><div><strong>Add drawing object</strong><small>Place on the drawing, or add and drag into position · coordinates optional</small></div></div>
                <form className="annotation-form" onSubmit={addDrawingObject}>
                  <label>Object type
                    <select value={lineCategory} onChange={event => setLineCategory(event.target.value)}>
                      <option value="road">Existing road · line</option>
                      <option value="polyline-road">Existing road · polyline</option>
                      <option value="proposed-road">Proposed road · line</option>
                      <option value="adjoining-boundary">Adjoining boundary · line</option>
                      <option value="polyline-boundary">Adjoining boundary · polyline</option>
                      <option value="reference-line">Reference line</option>
                      <option value="polyline-reference">Reference path · polyline</option>
                      <option value="custom-line">Custom line</option>
                      <option value="text-label">Text label / note</option>
                    </select>
                  </label>
                  <label>{lineCategory === 'text-label' ? 'Text' : <>Label / annotation text <small>(optional)</small></>}
                    <input value={lineLabel} onChange={event => setLineLabel(event.target.value)} placeholder={lineCategory === 'text-label' ? 'e.g. FIELD NOTE' : 'e.g. EXISTING ROAD, or leave blank'} required={lineCategory === 'text-label'} />
                  </label>
                  {lineCategory === 'text-label' && <div className="annotation-coordinates">
                    <label>Text size (mm)<input type="number" min={TEXT_SIZE_MM.min} max={TEXT_SIZE_MM.max} step="0.1" value={labelTextSize} onChange={event => setLabelTextSize(event.target.value)} /></label>
                    <label>Rotation (°, counter-clockwise)<input type="number" step="1" value={labelRotation} onChange={event => setLabelRotation(event.target.value)} /></label>
                  </div>}
                  {lineCategory.startsWith('polyline-') ? (
                    <label>Polyline vertices · optional typed coordinates
                      <textarea rows="5" value={polylineCoordinates} onChange={event => setPolylineCoordinates(event.target.value)} placeholder={'Optional · one Easting,Northing pair per line'} />
                    </label>
                  ) : <div className="annotation-coordinates">
                    <label>{lineCategory === 'text-label' ? 'Label Easting' : 'Start Easting'}<input type="number" value={startEasting} onChange={event => setStartEasting(event.target.value)} placeholder="optional" /></label>
                    <label>{lineCategory === 'text-label' ? 'Label Northing' : 'Start Northing'}<input type="number" value={startNorthing} onChange={event => setStartNorthing(event.target.value)} placeholder="optional" /></label>
                    {lineCategory !== 'text-label' && <>
                      <label>End Easting<input type="number" value={endEasting} onChange={event => setEndEasting(event.target.value)} placeholder="optional" /></label>
                      <label>End Northing<input type="number" value={endNorthing} onChange={event => setEndNorthing(event.target.value)} placeholder="optional" /></label>
                    </>}
                  </div>}
                  {lineCategory !== 'text-label' && <label>Line style
                    <select value={lineStyle} onChange={event => setLineStyle(event.target.value)}>
                      <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
                    </select>
                  </label>}
                  <label>Drawing layer<select value={annotationLayerId} onChange={event => setAnnotationLayerId(event.target.value)}>{drawingLayers.map(layer => <option key={layer.id} value={layer.id} disabled={layer.locked}>{layer.name}{layer.locked ? ' · locked' : ''}</option>)}</select></label>
                  <div className="annotation-actions">
                    {!placing
                      ? <button className="button primary" type="button" onClick={startPlacement} disabled={drawingLayers.find(layer => layer.id === annotationLayerId)?.locked}>{placementKind === 'label' ? 'Click to place label' : placementKind === 'polyline' ? 'Click to draw polyline' : 'Click to draw line'}</button>
                      : <>
                          {placementKind === 'polyline' && <button className="button primary" type="button" onClick={finishPolylinePlacement} disabled={pendingPoints.length < 2}>Finish polyline ({pendingPoints.length} points)</button>}
                          <button className="button secondary" type="button" onClick={cancelPlacement}>Cancel placing</button>
                        </>}
                    <button className="button secondary" type="submit" disabled={placing || drawingLayers.find(layer => layer.id === annotationLayerId)?.locked}>Add at centre</button>
                  </div>
                  {placing && <small className="subtle-text">{placementKind === 'label' ? 'Click the drawing where the label should go.' : placementKind === 'line' ? (pendingPoints.length ? 'Click the end point.' : 'Click the start point on the drawing.') : 'Click each vertex on the drawing, then choose Finish polyline.'}</small>}
                  {drawingLayers.find(layer => layer.id === annotationLayerId)?.locked && <small className="subtle-text">Selected layer is locked. Unlock it or choose another layer.</small>}
                  {annotationErrors.map((error, index) => <p className="error-text" key={index}>{error}</p>)}
                </form>
              </div>
            </section>
            <section className="panel annotations-list-panel">
              <div className="panel-heading"><div><strong>Drawing objects</strong><small>Edit labels and coordinate endpoints or remove a feature</small></div><span className={annotationValidation.valid ? 'validation-good' : 'validation-bad'}>{annotations.length} objects</span></div>
              {annotations.length === 0 ? <p className="subtle-text">No drawing annotations yet. Add a road, adjoining boundary, reference line or text label above.</p> :
                <div className="report-table-wrap"><table className="report-table annotation-table">
                  <thead><tr><th>Type</th><th>Layer</th><th>Label</th><th>Start / label E</th><th>Start / label N</th><th>End E</th><th>End N</th><th></th></tr></thead>
                  <tbody>{annotations.map(annotation => {
                    const locked = isDrawingObjectLocked(annotation, drawingLayers);
                    const first = annotation.kind === 'label' ? annotation.anchor
                      : annotation.kind === 'polyline' ? annotation.vertices[0] : annotation.start;
                    const last = annotation.kind === 'polyline' ? annotation.vertices[annotation.vertices.length - 1] : annotation.end;
                    return <Fragment key={annotation.id}>
                      <tr>
                        <td>{annotation.kind === 'label' ? 'Text label' : annotation.kind === 'polyline' ? annotation.category + ' · path' : annotation.category}</td>
                        <td><select disabled={locked} aria-label="Assign annotation layer" value={getAnnotationLayerId(annotation, drawingLayers)} onFocus={beginAnnotationEdit} onBlur={endAnnotationEdit} onChange={event => updateAnnotation(annotation.id, 'layerId', event.target.value)}>{drawingLayers.map(layer => <option key={layer.id} value={layer.id} disabled={layer.locked}>{layer.name}</option>)}</select></td>
                        <td><input disabled={locked} aria-label="Edit annotation label" value={annotation.label} onFocus={beginAnnotationEdit} onBlur={endAnnotationEdit} onChange={event => updateAnnotation(annotation.id, 'label', event.target.value)} /></td>
                        <td>{annotation.kind === 'polyline' ? finiteCoord(first.easting) : <input disabled={locked} aria-label="Edit annotation start Easting" type="number" value={first.easting} onFocus={beginAnnotationEdit} onBlur={endAnnotationEdit} onChange={event => updateAnnotation(annotation.id, annotation.kind === 'label' ? 'anchor.easting' : 'start.easting', event.target.value)} />}</td>
                        <td>{annotation.kind === 'polyline' ? finiteCoord(first.northing) : <input disabled={locked} aria-label="Edit annotation start Northing" type="number" value={first.northing} onFocus={beginAnnotationEdit} onBlur={endAnnotationEdit} onChange={event => updateAnnotation(annotation.id, annotation.kind === 'label' ? 'anchor.northing' : 'start.northing', event.target.value)} />}</td>
                        <td>{annotation.kind === 'line' && last ? <input disabled={locked} aria-label="Edit annotation end Easting" type="number" value={last.easting} onFocus={beginAnnotationEdit} onBlur={endAnnotationEdit} onChange={event => updateAnnotation(annotation.id, 'end.easting', event.target.value)} /> : last ? finiteCoord(last.easting) : '—'}</td>
                        <td>{annotation.kind === 'line' && last ? <input disabled={locked} aria-label="Edit annotation end Northing" type="number" value={last.northing} onFocus={beginAnnotationEdit} onBlur={endAnnotationEdit} onChange={event => updateAnnotation(annotation.id, 'end.northing', event.target.value)} /> : last ? finiteCoord(last.northing) : '—'}</td>
                        <td>{locked ? <span title="Layer locked">🔒</span> : <button className="icon-button" aria-label={'Delete annotation ' + annotation.label} onClick={() => removeAnnotation(annotation.id)}>×</button>}</td>
                      </tr>
                      {annotation.kind === 'label' && <tr className="polyline-edit-row">
                        <td colSpan="8"><div className="annotation-coordinates">
                          <label>Text size (mm)<input disabled={locked} type="number" min={TEXT_SIZE_MM.min} max={TEXT_SIZE_MM.max} step="0.1" value={annotation.textSizeMm ?? TEXT_SIZE_MM.default} onFocus={beginAnnotationEdit} onBlur={endAnnotationEdit} onChange={event => updateAnnotation(annotation.id, 'textSizeMm', event.target.value)} /></label>
                          <label>Rotation (° counter-clockwise, 0–359)<input disabled={locked} type="number" min="0" max="359" step="1" value={(((Number(annotation.rotationDeg) || 0) % 360) + 360) % 360} onFocus={beginAnnotationEdit} onBlur={endAnnotationEdit} onChange={event => updateAnnotation(annotation.id, 'rotationDeg', event.target.value)} /></label>
                        </div></td>
                      </tr>}
                      {annotation.kind === 'polyline' && <tr className="polyline-edit-row">
                        <td colSpan="8"><label>Polyline vertices · one Easting,Northing pair per line
                          <textarea disabled={locked} rows="3" defaultValue={annotation.vertices.map(point => point.easting + ',' + point.northing).join('\n')} onFocus={beginAnnotationEdit} onBlur={event => { updateAnnotation(annotation.id, 'vertices', event.target.value); endAnnotationEdit(); }} />
                        </label></td>
                      </tr>}
                    </Fragment>;
                  })}</tbody>
                </table></div>}
              {annotationValidation.errors.map((error, index) => <p className="error-text" key={index}>{error}</p>)}
            </section>
          </>
        )}

        {activeTab === 'plan' && (
          <>
            <SubdividePanel parcelPoints={summary?.points} unit={unit} planScale={planScale} drawingLayers={drawingLayers} setDrawingLayers={setDrawingLayers} setAnnotationsWithHistory={setAnnotationsWithHistory} saveTextFile={saveTextFile} setMessage={setMessage} />
            <section className="panel plan-setup-panel">
              <div className="panel-heading"><div><strong>Sheet setup and title block</strong><small>Landscape sheet · editable project metadata</small></div><span className="live-pill">Physical page layout</span></div>
              <div className="plan-settings">
                <label>Template profile<select value={templateId} onChange={event => setTemplateId(event.target.value)}>{Object.values(SURVEY_PLAN_TEMPLATES).map(template => <option key={template.id} value={template.id}>{template.label}</option>)}</select></label>
                <label>Plan title<input value={planTitle} onChange={event => setPlanTitle(event.target.value)} placeholder="SURVEY PLAN" /></label>
                <label>Paper size<select value={pageSize} onChange={event => changePaperSize(event.target.value)}>{Object.entries(SURVEY_PAGE_SIZES_MM).map(([key, size]) => <option key={key} value={key}>{key.replace('-landscape', '')} {key.endsWith('-landscape') ? 'landscape' : 'portrait'} · {size.width} × {size.height} mm</option>)}</select></label>
                <label>Plot scale<select value={planScale} onChange={event => setPlanScale(event.target.value)}><option value="auto">Auto fit (best scale)</option>{PLOT_SCALE_OPTIONS.map(value => <option key={value} value={value}>1:{value}</option>)}</select></label>
                <label>Property owner<input value={planDetails.propertyOwner} onChange={event => updatePlanDetail('propertyOwner', event.target.value)} placeholder="Name of owner / applicant" /></label>
                <label>Locality / town<input value={planDetails.locality} onChange={event => updatePlanDetail('locality', event.target.value)} placeholder="Village, town or layout" /></label>
                <label>Local Government Area<input value={planDetails.lga} onChange={event => updatePlanDetail('lga', event.target.value)} placeholder="LGA" /></label>
                <label>State<input value={planDetails.state} onChange={event => updatePlanDetail('state', event.target.value)} placeholder="State" /></label>
                <label>Surveyor's name<input value={planDetails.surveyorName} onChange={event => updatePlanDetail('surveyorName', event.target.value)} placeholder="Licensed surveyor's name" /></label>
                <label>Registration number<input value={planDetails.surveyorRegistration} onChange={event => updatePlanDetail('surveyorRegistration', event.target.value)} placeholder="Verify before use" /></label>
                <label>Surveyor's address <small>(optional)</small><input value={planDetails.surveyorAddress} onChange={event => updatePlanDetail('surveyorAddress', event.target.value)} placeholder="Office address for the title block" /></label>
                <label>Surveyor's phone <small>(optional)</small><input type="tel" value={planDetails.surveyorPhone} onChange={event => updatePlanDetail('surveyorPhone', event.target.value)} placeholder="Phone number" /></label>
                <label>Surveyor's email <small>(optional)</small><input type="email" value={planDetails.surveyorEmail} onChange={event => updatePlanDetail('surveyorEmail', event.target.value)} placeholder="name@firm.example" /></label>
                <label>Plan number<input value={planDetails.planNumber} onChange={event => updatePlanDetail('planNumber', event.target.value)} placeholder="Enter approved plan number" /></label>
                <label>Survey date<input type="date" value={planDetails.surveyDate} onChange={event => updatePlanDetail('surveyDate', event.target.value)} /></label>
                <label>Scale-factor / vector note<input value={scaleFactorNote} onChange={event => setScaleFactorNote(event.target.value)} placeholder="Optional verified job note; not calculated" /></label>
                <label>Horizontal page shift (mm)<input type="number" step="0.5" value={planOffsetXmm} onChange={event => setPlanOffsetXmm(event.target.value)} /></label>
                <label>Vertical page shift (mm)<input type="number" step="0.5" value={planOffsetYmm} onChange={event => setPlanOffsetYmm(event.target.value)} /></label>
                <label className="plan-checkbox"><input type="checkbox" checked={includeCoordinateSchedule} onChange={event => setIncludeCoordinateSchedule(event.target.checked)} /> Include coordinate schedule on PDF</label>
                <label className="plan-checkbox"><input type="checkbox" checked={showCoordinateGrid} onChange={event => setShowCoordinateGrid(event.target.checked)} /> Show Easting / Northing grid on the sheet{planModel?.gridInterval ? ' (every ' + planModel.gridInterval + ' ' + unit + ')' : ''}</label>
              </div>
              <section className="sheet-text-editor">
                <div className="sheet-text-heading"><strong>Custom sheet text</strong><small>Paper-space labels · position in millimetres</small></div>
                <div className="sheet-text-add">
                  <label>Text to add<input value={newSheetTextValue} onChange={event => setNewSheetTextValue(event.target.value)} placeholder="Enter a note or label" /></label>
                  <button className="button secondary" onClick={() => { try { const item = createSheetText({ text: newSheetTextValue, xMm: 40, yMm: 40 }); setSheetText(current => [...current, item]); setSelectedSheetTextId(item.id); } catch (error) { setMessage(error.message); } }}>+ Add text</button>
                </div>
                {sheetText.length > 0 && <div className="sheet-text-list">{sheetText.map(item => <button key={item.id} type="button" className={selectedSheetTextId === item.id ? 'sheet-text-item selected' : 'sheet-text-item'} onClick={() => setSelectedSheetTextId(item.id)}><span>{item.text}</span><small>{item.xMm.toFixed(1)}, {item.yMm.toFixed(1)} mm · {item.rotationDeg}°</small></button>)}</div>}
                {sheetText.find(item => item.id === selectedSheetTextId) && (() => { const item = sheetText.find(entry => entry.id === selectedSheetTextId); const update = (key, value) => setSheetText(current => current.map(entry => entry.id === item.id ? { ...entry, [key]: value } : entry)); return <div className="sheet-text-properties">
                  <label>Text<input value={item.text} onChange={event => update('text', event.target.value)} /></label>
                  <label>X (mm)<input type="number" step="0.5" value={item.xMm} onChange={event => update('xMm', Number(event.target.value))} /></label>
                  <label>Y (mm)<input type="number" step="0.5" value={item.yMm} onChange={event => update('yMm', Number(event.target.value))} /></label>
                  <label>Rotation (°)<input type="number" step="1" value={item.rotationDeg} onChange={event => update('rotationDeg', Number(event.target.value))} /></label>
                  <label>Font size (mm)<input type="number" min="0.5" step="0.5" value={item.fontSizeMm} onChange={event => update('fontSizeMm', Number(event.target.value))} /></label>
                  <label>Colour<input type="color" value={item.color} onChange={event => update('color', event.target.value)} /></label>
                  <label className="sheet-text-checkbox"><input type="checkbox" checked={item.bold} onChange={event => update('bold', event.target.checked)} /> Bold</label>
                  <button className="button danger" onClick={() => { setSheetText(current => current.filter(entry => entry.id !== item.id)); setSelectedSheetTextId(''); }}>Delete text</button>
                </div>; })()}
                {planModel && !planModel.error && (() => { const warnings = detectSheetTextCollisions(sheetText, planModel.textObstacles ?? [], planModel.page); return warnings.length ? <p className="sheet-text-warning">{warnings.length} text layout warning(s): {warnings.map(w => w.message).join(' ')}</p> : <p className="sheet-text-ok">No custom-text overlaps or page-margin overflow detected.</p>; })()}
              </section>
              {planModel?.error && <p className="error-text">{planModel.error}</p>}
              {planModel && !planModel.error && (
                <div className={planModel.fit.fits ? 'plan-fit-status fit' : 'plan-fit-status no-fit'}>
                  <strong>{planModel.fit.fits ? (planModel.autoFit ? 'Auto fit: scale 1:' + planModel.fittedScale : 'Scale fits the sheet') : (exportReady ? 'Chosen scale does not fit: shown at true size; export will use 1:' + exportModel.scale : 'Plan does not fit this sheet at any standard scale')}</strong>
                  <span>Geometry at 1:{planModel.scale}: {planModel.fit.drawnWidthMm.toFixed(1)} × {planModel.fit.drawnHeightMm.toFixed(1)} mm</span>
                  <span>Available drawing area: {planModel.fit.availableWidthMm.toFixed(1)} × {planModel.fit.availableHeightMm.toFixed(1)} mm</span>
                  <span>Page shift: X {planModel.fit.offsetXmm.toFixed(1)} mm · Y {planModel.fit.offsetYmm.toFixed(1)} mm</span>
                  {includeCoordinateSchedule && <span>Coordinate schedule: {planModel.schedule.fits ? points.length + ' points in ' + planModel.schedule.groups + ' column group(s)' : 'The sheet schedule supports up to 30 points.'}</span>}
                  {!planModel.fit.xFits || !planModel.fit.yFits ? <span>Geometry is outside the drawing frame. Adjust the page shifts, use a larger sheet or landscape, or select a smaller plotted scale.</span> : null}
                  {scaleNotice && <span>{scaleNotice}</span>}
                  {exportAdjusted && exportReady && <button type="button" className="button secondary" onClick={applyExportFit}>Use 1:{exportModel.scale}{exportModel.pageSizeAdjusted ? ' on ' + exportModel.fittedPageSize.replace('-landscape', ' landscape') : ''}</button>}
                </div>
              )}
              <div className="plan-preview-actions"><button className="button secondary" onClick={saveCurrentProject}>Pend / Save draft</button><button className="button primary" onClick={downloadPlanPdf} disabled={!exportReady}>Export vector PDF</button><small>Print at 100% / Actual size. Do not select “Fit to page”.</small></div>
            </section>
            <section className="panel coordinate-schedule-editor">
              <div className="panel-heading"><div><strong>Coordinate schedule</strong><small>Original entered point coordinates · {points.length} vertices</small></div><span className="live-pill">{includeCoordinateSchedule ? 'Included in PDF' : 'Preview only'}</span></div>
              <div className="report-table-wrap"><table className="report-table">
                <thead><tr><th>Point / beacon</th><th>Easting ({unit})</th><th>Northing ({unit})</th></tr></thead>
                <tbody>{points.map((point, index) => <tr key={point.id + '-' + index}>
                  <td>{point.beaconId || point.id || 'P' + (index + 1)}</td>
                  <td>{finiteCoord(point.easting)}</td><td>{finiteCoord(point.northing)}</td>
                </tr>)}</tbody>
              </table></div>
              <p className="subtle-text">The schedule uses the coordinates currently entered in the project. It does not transform, adjust or correct them.</p>
            </section>
            <section className="panel plan-preview-panel">
              <div className="panel-heading"><div><strong>Survey plan sheet preview</strong><small>{(planModel?.fittedPageSize ?? pageSize).replace('-landscape', '')} {(planModel?.fittedPageSize ?? pageSize).endsWith('-landscape') ? 'landscape' : 'portrait'} · millimetre page model · grid north</small></div><span className="live-pill">{planModel && !planModel.error ? '1:' + planModel.scale + (planModel.autoFit ? ' auto' : '') : '1:' + planScale}</span></div>
              {planSvgMarkup ? <div className="plan-preview-canvas sheet-text-drag-canvas" role="group" aria-label="Interactive survey plan sheet preview. Drag custom text to reposition it." onPointerDown={startSheetTextDrag} onPointerMove={moveSheetTextDrag} onPointerUp={endSheetTextDrag} onPointerCancel={endSheetTextDrag} dangerouslySetInnerHTML={{ __html: planSvgMarkup }} /> : <p className="subtle-text">Resolve the coordinate inputs to generate the plan sheet preview.</p>}
              <p className="plan-review-note">Draft layout only. It does not create a professional signature, SURCON seal or certification. Confirm the jurisdiction-specific title block, coordinate reference, calculations and all annotations with the responsible licensed surveyor before use.</p>
            </section>
          </>
        )}

        {activeTab === 'details' && (
          <section className="panel report-panel">
            <div className="panel-heading"><div><strong>Boundary segment report</strong><small>Whole-circle azimuth is measured clockwise from grid north</small></div></div>
            {!summary ? <p className="error-text">Resolve coordinate validation errors to calculate the segment report.</p> : (
              <div className="report-table-wrap"><table className="report-table"><thead><tr><th>From</th><th>To</th><th>ΔE ({unit})</th><th>ΔN ({unit})</th><th>Distance ({unit})</th><th>Azimuth</th><th>Quadrantal bearing</th></tr></thead><tbody>
                {summary.segments.map((segment, index) => <tr key={index}><td>{segment.fromId}</td><td>{segment.toId}</td><td>{fmt(segment.deltaE, 3)}</td><td>{fmt(segment.deltaN, 3)}</td><td>{fmt(segment.distance, 3)}</td><td>{formatDms(segment.azimuthDegrees).text}</td><td>{segment.quadrantBearing}</td></tr>)}
              </tbody></table></div>
            )}
            <p className="subtle-text">Values are computed from the entered coordinates. Confirm the direction convention and compare the output with field observations before professional use.</p>
          </section>
        )}


        {activeTab === 'cloud' && (
          <>
            <section className="panel cloud-account-panel">
              <div className="panel-heading">
                <div><strong>Your account</strong><small>Username and password · your projects and surveyor profile are private to you</small></div>
                <span className={'cloud-status-pill ' + cloudStatus}>
                  {cloudStatus === 'connected' ? 'Authenticated' :
                    cloudStatus === 'checking' ? 'Checking…' :
                    cloudStatus === 'signed-out' ? 'Sign-in required' :
                    cloudStatus === 'setup-required' ? 'Setup required' : 'Connection issue'}
                </span>
              </div>
              <div className="cloud-account-body">
                <div>
                  <strong>{cloudUser?.email ?? 'Not signed in'}</strong>
                  <small>{cloudStatus === 'connected'
                    ? 'Your cloud projects and files belong to this account only. Other users cannot see them.'
                    : cloudError || 'Checking your session.'}</small>
                </div>
                <div className="cloud-actions">
                  {cloudStatus === 'connected' && <button type="button" className="button secondary" onClick={signOut}>Sign out</button>}
                  <button type="button" className="button secondary" disabled={cloudBusy || cloudStatus === 'checking'} onClick={refreshCloudSession}>Check connection</button>
                </div>
              </div>
              {(cloudStatus === 'signed-out' || cloudStatus === 'error') && (
                <AuthPanel className="auth-panel cloud-auth" onSignedIn={refreshCloudSession} />
              )}
              {cloudStatus === 'connected' && cloudUser?.profile && (
                <div className="cloud-profile">
                  <strong>Surveyor profile{cloudUser.name ? ' · ' + cloudUser.name : ''}</strong>
                  <small>Saves the surveyor name, registration, address, phone and email from Sheet setup to your account, so they fill new plans on any device.</small>
                  <button type="button" className="button secondary" disabled={cloudBusy} onClick={saveSurveyorProfile}>Save current surveyor details to my profile</button>
                </div>
              )}
              {cloudStatus === 'connected' && <p className="success-text">Your session is active. Cloud project records and uploaded files are private to your authenticated identity.</p>}
              {cloudStatus === 'setup-required' && <p className="error-text">Sign-in is not available right now.</p>}
              {cloudError && cloudStatus !== 'connected' && <p className="error-text">{cloudError}</p>}
            </section>

            <section className="panel cloud-projects-panel">
              <div className="panel-heading">
                <div><strong>Project synchronization</strong><small>IndexedDB remains your offline workspace. Cloud sync is an explicit action.</small></div>
                <span className="live-pill">{cloudProjects.length} cloud projects</span>
              </div>
              <div className="cloud-sync-summary">
                <div><strong>{savedProjects.length}</strong><small>Local projects</small></div>
                <div><strong>{cloudProjects.length}</strong><small>Cloud projects</small></div>
                <div><strong>24 MiB</strong><small>Maximum per uploaded file</small></div>
              </div>
              <div className="cloud-actions cloud-sync-actions">
                <button type="button" className="button primary" disabled={cloudStatus !== 'connected' || cloudBusy} onClick={syncCurrentProjectToCloud}>
                  {cloudBusy ? 'Working…' : 'Sync current project'}
                </button>
                <button type="button" className="button secondary" disabled={cloudStatus !== 'connected' || cloudBusy || savedProjects.length === 0} onClick={syncAllLocalProjectsToCloud}>Sync all local projects</button>
                <button type="button" className="button secondary" disabled={cloudStatus !== 'connected' || cloudBusy} onClick={refreshCloudProjects}>Refresh cloud list</button>
              </div>
              <p className="cloud-notice" role="status">{cloudNotice}</p>
              {cloudError && cloudStatus === 'connected' && <p className="error-text">{cloudError}</p>}
              <div className="cloud-project-list">
                {cloudProjects.length === 0
                  ? <p className="subtle-text">{cloudStatus === 'connected' ? 'No cloud projects yet. Save a project locally, then choose Sync current project.' : 'Sign in to view your private cloud projects.'}</p>
                  : cloudProjects.map(project => (
                    <button
                      type="button"
                      key={project.id}
                      className={'cloud-project-row ' + (cloudSelectedProjectId === project.id ? 'selected' : '')}
                      onClick={() => setCloudSelectedProjectId(project.id)}
                    >
                      <span><strong>{project.name}</strong><small>Updated {new Date(project.updatedAt).toLocaleString()}</small></span>
                      <span className="cloud-project-arrow">›</span>
                    </button>
                  ))}
              </div>
              <div className="cloud-actions cloud-file-actions">
                <button type="button" className="button secondary" disabled={cloudStatus !== 'connected' || cloudBusy || !cloudSelectedProjectId} onClick={pullSelectedCloudProject}>Download selected cloud project</button>
                <button type="button" className="button secondary" disabled={cloudStatus !== 'connected' || cloudBusy || !activeProjectId} onClick={uploadCurrentBackupToCloud}>Back up current project JSON</button>
                <button type="button" className="button secondary" disabled={cloudStatus !== 'connected' || cloudBusy || !activeProjectId || !exportReady || !exportModel?.fit?.fits} onClick={uploadCurrentPdfToCloud}>Upload current draft PDF</button>
                <button type="button" className="button secondary" disabled={cloudStatus !== 'connected' || cloudBusy || !cloudSelectedProjectId} onClick={() => refreshCloudFiles().catch(error => setCloudError(error.message))}>Refresh files</button>
              </div>
              <div className="cloud-files-list">
                <div className="cloud-files-heading"><strong>Private project files</strong><small>{cloudFiles.length} files in selected cloud project</small></div>
                {cloudFiles.length === 0
                  ? <p className="subtle-text">No files listed. Select a cloud project and refresh its files, or upload a PDF/JSON backup from the current project.</p>
                  : cloudFiles.map(file => (
                    <div className="cloud-file-row" key={file.id}>
                      <span><strong>{file.file_name || 'Survey file'}</strong><small>{file.mime_type} · {(file.file_size / 1024).toFixed(1)} KB · {new Date(file.created_at).toLocaleString()}</small></span>
                      <button type="button" className="button secondary" onClick={() => downloadSelectedCloudFile(file)}>Download</button>
                    </div>
                  ))}
              </div>
            </section>
          </>
        )}

        {activeTab === 'projects' && (
          <section className="panel projects-panel">
            <div className="panel-heading"><div><strong>Saved survey projects</strong><small>Local browser storage · Cloudflare sync is available in the Cloud Sync workspace</small></div><div className="saved-project-actions"><button className="button secondary" onClick={startNewProject}>+ New project</button><span className="live-pill">{savedProjects.length} saved</span></div></div>
            {savedProjects.length === 0 ? <p className="subtle-text">No projects have been saved in this browser. Use “Save locally” to store the current draft.</p> :
              <div className="saved-project-list">{savedProjects.map(project => <div className="saved-project-row" key={project.id}>
                <div><strong>{project.name}</strong><small>{(project.status ?? 'in-progress').toUpperCase()} · {project.pointCount} coordinate points · Updated {new Date(project.updatedAt).toLocaleString()}</small></div>
                <div className="saved-project-actions">
                  <button className="button secondary" onClick={() => { setSelectedProjectId(project.id); getProject(project.id).then(record => { setActiveProjectId(record.id); setProjectName(record.name); setProjectStatus(record.status ?? 'in-progress'); setUnit(record.unit); setCrs(record.crs); setCrsConfirmed(record.crsConfirmed); setPoints(record.points); replaceAnnotationState(record.annotations ?? []); setDrawingLayers(normalizeDrawingLayers(record.layers)); setSheetText(Array.isArray(record.sheetText) ? record.sheetText : []); setSelectedSheetTextId(''); setPlanDetails({ ...EMPTY_PLAN_DETAILS, ...(record.planDetails ?? {}) }); setPageSize(record.pageSize ?? 'A4'); setPlanScale(String(record.planScale ?? 500)); setTemplateId(record.templateId ?? 'standard'); setPlanTitle(record.planTitle ?? 'SURVEY PLAN'); setScaleFactorNote(record.scaleFactorNote ?? ''); setIncludeCoordinateSchedule(record.includeCoordinateSchedule !== false); setShowCoordinateGrid(record.showCoordinateGrid === true); setPlanOffsetXmm(String(record.planOffsetXmm ?? 0)); setPlanOffsetYmm(String(record.planOffsetYmm ?? 0)); setMessage('Opened local project: ' + record.name + '.'); }).catch(error => setMessage(error.message)); }}>Open</button>
                  <button className="button danger" onClick={async () => { if (!window.confirm('Delete ' + project.name + ' from this browser?')) return; await deleteProject(project.id); if (activeProjectId === project.id) setActiveProjectId(null); setSavedProjects(await listProjects()); setMessage('Project deleted.'); }}>Delete</button>
                </div>
              </div>)}</div>}
            <div className="project-storage-note">Local projects remain available offline on this browser. Use Cloud Sync to copy project records and private PDF/JSON backups to Cloudflare. Keep a separate backup for important field work.</div>
          </section>
        )}
        {activeTab === 'traverse' && (
          <section className="panel traverse-panel">
            <div className="panel-heading"><div><strong>Traverse observations</strong><small>Separate workflow for observed distances and whole-circle azimuths</small></div></div>
            <div className="traverse-intro">Enter each traverse side in sequence. Angles are entered as degrees, clockwise from grid north. Raw observations are never overwritten by adjustment results.</div>
            <div className="report-table-wrap"><table className="report-table"><thead><tr><th>Side</th><th>Distance ({unit})</th><th>Azimuth (°)</th><th></th></tr></thead><tbody>
              {traverseSides.map((side, index) => <tr key={index}><td>{side.id}</td><td><input type="number" value={side.distance} onChange={event => updateTraverseSide(index, 'distance', event.target.value)} /></td><td><input type="number" value={side.azimuthDegrees} onChange={event => updateTraverseSide(index, 'azimuthDegrees', event.target.value)} /></td><td><button className="icon-button" onClick={() => setTraverseSides(current => current.filter((_, i) => i !== index))}>×</button></td></tr>)}
            </tbody></table></div>
            <div className="traverse-controls">
              <button className="button secondary" onClick={() => setTraverseSides(current => [...current, { id: String(current.length + 1), distance: 10, azimuthDegrees: 0 }])}>+ Add traverse side</button>
              <label>Adjustment method<select value={adjustmentMethod} onChange={event => setAdjustmentMethod(event.target.value)}><option value="bowditch">Bowditch / Compass Rule</option><option value="transit">Transit Rule</option></select></label>
              <button className="button primary" onClick={runTraverse}>Compute & adjust</button>
            </div>
            {traverseError && <p className="error-text">{traverseError}</p>}
            {traverseResult && <div className="traverse-results">
              <h3>Closure and adjustment report</h3>
              <div className="metrics compact-metrics">
                <Metric label="Linear misclosure" value={fmt(traverseResult.summary.linearMisclosure, 5)} unit={unit} note="Before adjustment" />
                <Metric label="Relative precision" value={traverseResult.summary.relativePrecision ? '1 : ' + Math.round(traverseResult.summary.relativePrecision).toLocaleString() : 'Zero closure'} unit="" note="Perimeter / misclosure" />
                <Metric label="Adjusted residual" value={fmt(traverseResult.residual, 8)} unit={unit} note="After selected adjustment" />
              </div>
              <div className="report-table-wrap"><table className="report-table"><thead><tr><th>Side</th><th>Raw latitude</th><th>Lat. correction</th><th>Raw departure</th><th>Dep. correction</th><th>Adjusted lat.</th><th>Adjusted dep.</th></tr></thead><tbody>
                {traverseResult.adjustedSides.map((side, index) => <tr key={index}><td>{side.id}</td><td>{fmt(side.latitude, 5)}</td><td>{fmt(side.correctionLatitude, 5)}</td><td>{fmt(side.departure, 5)}</td><td>{fmt(side.correctionDeparture, 5)}</td><td>{fmt(side.adjustedLatitude, 5)}</td><td>{fmt(side.adjustedDeparture, 5)}</td></tr>)}
              </tbody></table></div>
              <p className="subtle-text">Adjustment method: {traverseResult.method}. Review observation suitability, traverse conditions and professional requirements before adopting adjusted coordinates.</p>
            </div>}
          </section>
        )}

        <footer className="app-footer">SurveyDraft NG is a drafting aid. No datum transformation is applied. All plans require independent professional verification and licensed-surveyor certification where applicable.</footer>
      </main>
      {tourOpen && <Tour onTab={setActiveTab} onClose={closeTour} />}
      {legalDoc && <LegalDialog doc={legalDoc} onClose={() => setLegalDoc(null)} onSwitch={setLegalDoc} />}
    </div>
  );
}

// Plain text for .csv/.txt, or the first worksheet of an Excel file as CSV text.
async function readImportText(file) {
  if (/\.(xls|xlsx)$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return isXlsxZip(bytes) ? xlsxToCsv(bytes) : xlsToCsv(bytes);
  }
  return file.text();
}

function finiteCoord(value) {
  return Number.isFinite(Number(value)) && value !== '' ? Number(value).toFixed(3) : '—';
}

function Metric({ label, value, unit, note }) {
  return <div className="metric-card"><span>{label}</span><strong>{value} <small>{unit}</small></strong><em>{note}</em></div>;
}
