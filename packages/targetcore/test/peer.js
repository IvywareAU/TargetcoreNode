'use strict'
// The other process of the tests: a hub that echoes until its parent disconnects.
const { Hub } = require('..')
const [address, pipe] = process.argv.slice(2)
const hub = new Hub(address)
hub.map('Echo', (m) => m.reply('Echo.Reply', m.body ?? m.data))
hub.listen({ pipe }).then(() => process.send('ready'))
process.on('disconnect', () => hub.close())
