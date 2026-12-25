import { Message, Field, type Scalar, type ListItem } from '../lib/index.js'

const m: Message = new Message('Cue')
const f: Field = m.root.set('Channel', 12, { type: 'uint16' })
const v: Scalar | ListItem[] | undefined = m.root.get('Channel')
m.root.set('Levels', [1, 2n, 'x', true])
for (const child of m.root) child.setAttribute('unit', 'dmx')
// @ts-expect-error objects are not values
m.root.set('Bad', {})
export { f, v }
