import { Hub, createIdentity, type ReceivedMessage } from '../lib/index.js'
import { Message } from '@ivyware/msgcore'

const hub = new Hub('App', { security: { identity: 'a', allowList: 'b', revocationList: false } })
hub.map('Cue.*', (m) => m.reply('Done', m.body ?? m.data)).unref()
hub.on('undeliverable', ({ to, reason }) => console.log(to.length, reason.length))
hub.on('disconnect', (peer, { retrying }) => console.log(peer.length, retrying))
export async function run (): Promise<ReceivedMessage> {
  await hub.listen({ tcp: 4000, host: '0.0.0.0' }, { accept: 'App.*' })
  await hub.connect('Net', { pipe: 'net' }, { signal: AbortSignal.timeout(1) })
  hub.send('Net', 'Hi', new Message('Hi'))
  for await (const m of hub) console.log(m.id)
  return hub.next('Hi', { from: 'Net' })
}
export const line: string = createIdentity('App', 'app.key').allowListLine
hub.listen({ serial: 'COM3' })
// @ts-expect-error one transport at a time
hub.listen({ tcp: 1, pipe: 'x' })
// @ts-expect-error objects are not data
hub.send('Net', 'Hi', {})
