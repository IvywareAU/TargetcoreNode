'use strict'
const { Message } = require('@ivyware/msgcore')

const cue = new Message('Cue')
cue.root.set('Scene', 'Sunrise')
cue.root.set('Fade', 2.5)
cue.root.set('Levels', [0, 128, 255])
const lamp = cue.root.set('Lamp', 'Front wash')
lamp.set('Channel', 12, { type: 'uint16' })
lamp.setAttribute('unit', 'dmx')

console.log(cue.toJSONText({ indent: 2 }))
