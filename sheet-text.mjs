// Paper-space custom text helpers for SurveyDraft NG. Coordinates are millimetres.
export function createSheetText(input = {}) {
  const text = String(input.text ?? '').trim();
  if (!text) throw new TypeError('Sheet text cannot be empty.');
  const finite = value => Number.isFinite(Number(value));
  return {
    id: String(input.id ?? (globalThis.crypto?.randomUUID?.() ?? 'sheet-text-' + Date.now())),
    text,
    xMm: finite(input.xMm) ? Number(input.xMm) : 40,
    yMm: finite(input.yMm) ? Number(input.yMm) : 40,
    rotationDeg: finite(input.rotationDeg) ? Number(input.rotationDeg) : 0,
    fontSizeMm: finite(input.fontSizeMm) && Number(input.fontSizeMm) > 0 ? Number(input.fontSizeMm) : 3,
    fontFamily: String(input.fontFamily ?? 'Arial, sans-serif'),
    align: ['left', 'center', 'right'].includes(input.align) ? input.align : 'left',
    color: /^#[0-9a-f]{6}$/i.test(input.color ?? '') ? input.color : '#172b36',
    bold: input.bold === true,
    italic: input.italic === true,
    locked: input.locked === true
  };
}

export function estimateSheetTextBounds(item, options = {}) {
  const text = String(item?.text ?? '');
  const size = Number(item?.fontSizeMm ?? 3);
  if (!text.trim() || !Number.isFinite(size) || size <= 0) return null;
  const xMm = Number(item?.xMm), yMm = Number(item?.yMm), rotationDeg = Number(item?.rotationDeg ?? 0);
  if (!Number.isFinite(xMm) || !Number.isFinite(yMm) || !Number.isFinite(rotationDeg)) return null;
  const width = Math.max(size * 0.6, text.length * size * 0.58);
  const height = size * 1.25;
  const align = item.align ?? 'left';
  const left = align === 'center' ? -width / 2 : align === 'right' ? -width : 0;
  const right = left + width;
  const bottom = -height;
  const top = 0;
  const offset = Number(options.rotationOffsetDeg ?? 0);
  if (!Number.isFinite(offset)) return null;
  const angle = (rotationDeg + offset) * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const corners = [[left,bottom],[left,top],[right,bottom],[right,top]].map(([x,y]) => ({
    x: xMm + x*cos - y*sin,
    y: yMm + x*sin + y*cos
  }));
  return {
    corners,
    left: Math.min(...corners.map(p=>p.x)), right: Math.max(...corners.map(p=>p.x)),
    bottom: Math.min(...corners.map(p=>p.y)), top: Math.max(...corners.map(p=>p.y))
  };
}

export function detectSheetTextCollisions(textItems = [], obstacles = [], page = {width:297,height:210}, marginMm = 5) {
  const items = (Array.isArray(textItems) ? textItems : []).map(item => ({item,bounds:estimateSheetTextBounds(item)})).filter(x=>x.bounds);
  const rectangles = [
    ...items.map(({item,bounds})=>({id:item.id,label:item.text,kind:'text',bounds})),
    ...(Array.isArray(obstacles)?obstacles:[])
      .map((o,index)=>({id:o?.id ?? 'layout-' + index,label:o?.label ?? o?.name ?? 'Sheet element',kind:'layout',bounds:o?.bounds ?? o}))
      .filter(o=>o.bounds && ['left','right','bottom','top'].every(key=>Number.isFinite(Number(o.bounds[key]))) && Number(o.bounds.left)<Number(o.bounds.right) && Number(o.bounds.bottom)<Number(o.bounds.top))
      .map(o=>({...o,bounds:{left:Number(o.bounds.left),right:Number(o.bounds.right),bottom:Number(o.bounds.bottom),top:Number(o.bounds.top)}}))
  ];
  const overlaps=(a,b)=>a.left < b.right && a.right > b.left && a.bottom < b.top && a.top > b.bottom;
  const warnings=[];
  for (const {item,bounds} of items) {
    if (bounds.left < marginMm || bounds.bottom < marginMm || bounds.right > page.width-marginMm || bounds.top > page.height-marginMm) {
      warnings.push({type:'overflow',id:item.id,label:item.text,message:'Text extends beyond the printable sheet margin.'});
    }
  }
  for(let i=0;i<rectangles.length;i++) for(let j=i+1;j<rectangles.length;j++) {
    const a=rectangles[i],b=rectangles[j];
    if(overlaps(a.bounds,b.bounds)) warnings.push({type:'overlap',ids:[a.id,b.id],labels:[a.label,b.label],message:a.kind==='text'&&b.kind==='text'?'Custom text overlaps another custom text object.':'Custom text may overlap a sheet layout element.'});
  }
  return warnings;
}
