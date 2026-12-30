import { useMemo, useState } from 'react';
import { subdivideParcel, subdivisionToAnnotations, subdivisionToCsv, SUBDIVISION_ID_PREFIX, SubdivisionError } from './subdivide.mjs';
import { createCustomDrawingLayer } from './drawing.mjs';

const LAYER_NAME = 'Subdivision';

export default function SubdividePanel({ parcelPoints, unit, planScale, drawingLayers, setDrawingLayers, setAnnotationsWithHistory, saveTextFile, setMessage }) {
  const [mode, setMode] = useState('equal');
  const [count, setCount] = useState('4');
  const [plotArea, setPlotArea] = useState('600');
  const [roadWidth, setRoadWidth] = useState('0');
  const [roadPosition, setRoadPosition] = useState('side');
  const [azimuth, setAzimuth] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const areaUnit = unit === 'm' ? 'm²' : 'ft²';
  const ready = Array.isArray(parcelPoints) && parcelPoints.length >= 3;
  const totals = useMemo(() => result ? {
    plots: result.plots.reduce((sum, plot) => sum + plot.area, 0),
    road: result.road?.area ?? 0, remainder: result.remainder?.area ?? 0
  } : null, [result]);

  const compute = event => {
    event.preventDefault();
    try {
      const next = subdivideParcel(parcelPoints, { mode, count, plotArea, roadWidth, roadPosition, frontageAzimuth: azimuth });
      setResult(next); setError('');
    } catch (problem) {
      setResult(null);
      setError(problem instanceof SubdivisionError ? problem.message : 'Could not divide this parcel: ' + problem.message);
    }
  };

  const apply = () => {
    if (!result) return;
    let layer = drawingLayers.find(item => item.name === LAYER_NAME);
    if (!layer) {
      layer = createCustomDrawingLayer(LAYER_NAME, '#000000', drawingLayers);
      setDrawingLayers([...drawingLayers, layer]);
    }
    const numericScale = Number(planScale) > 0 ? Number(planScale) : 500;
    const objects = subdivisionToAnnotations(result, { layerId: layer.id, scale: numericScale, unit });
    setAnnotationsWithHistory(current => [...current.filter(item => !String(item.id).startsWith(SUBDIVISION_ID_PREFIX)), ...objects]);
    setMessage('Layout added to the plan sheet: ' + result.plots.length + ' plots. Check it, then export the PDF.');
  };
  const remove = () => {
    setAnnotationsWithHistory(current => current.filter(item => !String(item.id).startsWith(SUBDIVISION_ID_PREFIX)));
    setMessage('Subdivision layout removed from the sheet.');
  };

  return <section className="panel subdivide-panel">
    <div className="panel-heading"><div><strong>Divide parcel into plots</strong><small>Equal-area plots, plots of a set size, with an optional access road</small></div></div>
    {!ready && <p className="muted">Enter or import the parcel boundary first.</p>}
    <form className="subdivide-form" onSubmit={compute}>
      <label>Divide by
        <select value={mode} onChange={event => setMode(event.target.value)}>
          <option value="equal">Number of equal plots</option>
          <option value="size">Plot size (as many as fit)</option>
        </select>
      </label>
      {mode === 'equal'
        ? <label>Number of plots<input type="number" min="2" max="200" step="1" value={count} onChange={event => setCount(event.target.value)} required /></label>
        : <label>Plot size ({areaUnit})<input type="number" min="0" step="any" value={plotArea} onChange={event => setPlotArea(event.target.value)} required /></label>}
      <label>Access road width ({unit}) — 0 for none<input type="number" min="0" step="any" value={roadWidth} onChange={event => setRoadWidth(event.target.value)} /></label>
      {Number(roadWidth) > 0 && <label>Road position
        <select value={roadPosition} onChange={event => setRoadPosition(event.target.value)}>
          <option value="side">Along one side (single row of plots)</option>
          <option value="central">Through the middle (plots both sides)</option>
        </select>
      </label>}
      <label>Frontage direction (degrees, optional)<input type="number" step="any" value={azimuth} onChange={event => setAzimuth(event.target.value)} placeholder="longest boundary" /></label>
      <button className="button primary" type="submit" disabled={!ready}>Calculate layout</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {result && <div className="subdivide-result">
      <p>Parcel {result.parcelArea.toFixed(3)} {areaUnit} → {result.plots.length} plots ({totals.plots.toFixed(3)} {areaUnit})
        {result.road ? ', road ' + totals.road.toFixed(3) + ' ' + areaUnit : ''}
        {result.remainder ? ', remainder ' + totals.remainder.toFixed(3) + ' ' + areaUnit : ''}.</p>
      {result.notes.map(note => <p className="muted" key={note}>{note}</p>)}
      <div className="table-scroll"><table>
        <thead><tr><th>Plot</th><th>Area ({areaUnit})</th><th>Beacons</th></tr></thead>
        <tbody>
          {result.plots.map(plot => <tr key={plot.number}><td>{plot.number}</td><td>{plot.area.toFixed(3)}</td><td>{plot.beacons.join(' – ')}</td></tr>)}
          {result.road && <tr><td>Road</td><td>{result.road.area.toFixed(3)}</td><td>{result.road.beacons.join(' – ')}</td></tr>}
          {result.remainder && <tr><td>Remainder</td><td>{result.remainder.area.toFixed(3)}</td><td>{result.remainder.beacons.join(' – ')}</td></tr>}
        </tbody>
      </table></div>
      <div className="panel-actions">
        <button className="button primary" type="button" onClick={apply}>Add layout to plan sheet</button>
        <button className="button secondary" type="button" onClick={() => saveTextFile(subdivisionToCsv(result, unit), 'text/csv', 'layout-coordinates.csv', 'Beacon and plot schedule downloaded.')}>Download coordinates (CSV)</button>
        <button className="button secondary" type="button" onClick={remove}>Remove layout from sheet</button>
      </div>
      <p className="muted">Draft computation only. New beacon positions are calculated, not surveyed; a licensed surveyor must check the layout, set out the beacons and approve it before use.</p>
    </div>}
  </section>;
}
