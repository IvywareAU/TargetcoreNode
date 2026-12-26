'use strict'
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('service', {
  state: () => ipcRenderer.invoke('state'),
  machine: () => ipcRenderer.invoke('machine'),
  onState: (handler) => { ipcRenderer.on('state', (event, value) => handler(value)) },
  onTick: (handler) => { ipcRenderer.on('tick', (event, value) => handler(value)) }
})
