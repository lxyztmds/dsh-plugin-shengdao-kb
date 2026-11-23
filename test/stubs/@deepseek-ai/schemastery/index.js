// 仅用于离线单测的桩：真实 schemastery 由 DSH 宿主提供
function chain() {
  const o = {}
  for (const m of ['default', 'description', 'role', 'step', 'min', 'max']) o[m] = () => o
  return o
}
const z = { object: (shape) => ({ shape }), string: chain, number: chain, boolean: chain }
export default z
