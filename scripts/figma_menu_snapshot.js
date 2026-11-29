// Keep only unfinished transfers in the plugin's memory.
const transfers = globalThis.gurmanMenuPdfTransfers ??= new Map();
if (request.discard) {
  transfers.delete(request.transferId);
  return true;
}
const chunkSize = 3 * 1024 * 1024;
function chunk(pdf, offset) {
  const end = Math.min(offset + chunkSize, pdf.length);
  if (end === pdf.length) transfers.delete(request.transferId);
  return {bytes: figma.base64Encode(pdf.slice(offset, end)), offset, total: pdf.length};
}
if (request.offset) {
  const pdf = transfers.get(request.transferId);
  if (!pdf) throw new Error('PDF transfer expired. Start the export again.');
  return chunk(pdf, request.offset);
}

const menu = await figma.getNodeByIdAsync(request.pageId);
if (menu?.type !== 'PAGE') throw new Error('Menu page was not found');
await menu.loadAsync();

const frames = request.frameId || request.singleFrameId
  ? [await figma.getNodeByIdAsync(request.frameId || request.singleFrameId)]
  : menu.children.filter(node => node.type === 'FRAME').sort((a, b) => a.x - b.x);

if (frames.some(frame => frame?.type !== 'FRAME' || frame.parent.id !== menu.id)) {
  throw new Error('A printable frame is outside the expected menu page');
}

function isVisible(node, frame) {
  for (let current = node; current.id !== frame.id; current = current.parent) {
    if (!current.visible) return false;
  }
  return true;
}

function describe(frame) {
  const dishes = frame.findAllWithCriteria({types: ['INSTANCE']}).filter(node =>
    node.componentProperties['Название#66:0'] && isVisible(node, frame)
  ).map(node => {
    const props = node.componentProperties;
    return {
      id: node.id,
      name: props['Название#66:0'].value,
      weight: props['Вес#66:2'].value,
      price: props['Цена#66:3'].value,
      description: props['Показать состав#66:5'].value ? props['Состав#66:1'].value : '',
    };
  });
  return {id: frame.id, name: frame.name, visible: frame.visible, dishes};
}

if (!request.frameId) return frames.map(describe);

const [frame] = frames;
if (!frame.visible) throw new Error('Cannot export hidden frame: ' + frame.name);
const pdf = await frame.exportAsync({format: 'PDF'});
if (pdf.length > chunkSize) transfers.set(request.transferId, pdf);
return {frame: describe(frame), ...chunk(pdf, 0)};
