'use strict'
const $ = (id) => document.getElementById(id)

function showState (state) {
  $('state').textContent = state === 'connected' ? 'Connected' : 'Waiting for the service. Start it with: npm run service'
  $('ask').disabled = state !== 'connected'
}
window.service.onState(showState)
window.service.state().then(showState)
window.service.onTick(({ number, upSeconds }) => {
  $('number').textContent = number
  $('up').textContent = `The service has run for ${upSeconds.toFixed(1)} seconds.`
})
$('ask').addEventListener('click', async () => {
  try {
    const rows = Object.entries(await window.service.machine()).flatMap(([name, value]) =>
      [['dt', name], ['dd', value]].map(([tag, text]) => Object.assign(document.createElement(tag), { textContent: text })))
    $('machine').replaceChildren(...rows)
  } catch {
    $('machine').textContent = 'The service did not answer.'
  }
})
