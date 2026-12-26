'use strict'
const $ = (id) => document.getElementById(id)
const events = new EventSource('events')
const on = (name, handler) => events.addEventListener(name, (event) => handler(JSON.parse(event.data)))
let me

on('hello', (hello) => {
  me = hello
  document.title = $('address').textContent = me.address
  $('status').textContent = ''
})
on('tabs', (addresses) => {
  const chosen = $('to').value
  const others = addresses.filter((address) => address !== me.address)
  $('to').replaceChildren(...others.map((address) => new Option(address, address, false, address === chosen)))
  $('status').textContent = others.length ? '' : 'Open this page in another tab to have somebody to write to.'
})
on('message', ({ from, message: { Note } }) => {
  if (!Note) return
  const item = document.createElement('li')
  item.style.borderColor = Note.Color
  item.append(Object.assign(document.createElement('b'), { textContent: from }),
    Object.assign(document.createElement('span'), { textContent: Note.Text }))
  $('received').prepend(item)
})
on('undeliverable', ({ to }) => { $('status').textContent = `${to} is gone.` })
events.onerror = () => { $('status').textContent = 'The server is not answering. Trying again.' }

$('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const message = { Note: { Text: $('text').value, Color: $('color').value } }
  const response = await fetch('send', {
    method: 'POST',
    body: JSON.stringify({ key: me.key, to: $('to').value, message })
  }).catch(() => null)
  if (response?.ok) $('text').value = ''
  else $('status').textContent = `Not sent. ${response ? await response.text() : 'The server is not answering.'}`
})
