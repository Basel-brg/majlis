import { contextBridge, ipcRenderer as ipc, webUtils } from 'electron'
import type { Bridge } from '../types'
const bridge: Bridge = {
  privacy: (arg) => ipc.invoke('privacy', arg),
  addClaude: (name) => ipc.invoke('addClaude', name),
  refreshModels: () => ipc.invoke('refreshModels'),
  preferences: (p) => ipc.invoke('prefs', p),
  connection: (id, action) => ipc.invoke('connection', { id, action }),
  search: (query) => ipc.invoke('search', query),
  side: (loc, question) => ipc.invoke('side', { loc, question }),
  decisions: () => ipc.invoke('decisions'),
  record: (d) => ipc.invoke('record', d),
  exportFile: (chat, decision) => ipc.invoke('export', { chat, decision }),
  testReview: (key) => ipc.invoke('testReview', key),
  init: () => ipc.invoke('init'),
  list: () => ipc.invoke('list'),
  load: (id) => ipc.invoke('load', id),
  configure: (config) => ipc.invoke('configure', config),
  send: (id, question, config, attachment, temporary, group) =>
    ipc.invoke('send', { id, question, config, files: attachment, temporary, group }),
  pick: () => ipc.invoke('pick'),
  preview: (key, paths) => ipc.invoke('preview', { key, paths }),
  execute: (input) => ipc.invoke('execute', input),
  reviews: (chat) => ipc.invoke('reviews', chat),
  decide: (key, accept) => ipc.invoke('decide', { key, accept }),
  action: (op, id, participant, files) => ipc.invoke('action', { op, id, participant, files }),
  stop: (id) => ipc.invoke('stop', id),
  skip: (id) => ipc.invoke('skip', id),
  pin: (chatId, item) => ipc.invoke('pin', { chatId, item }),
  renameChat: (id, title) => ipc.invoke('renameChat', { id, title }),
  togglePinChat: (id) => ipc.invoke('togglePinChat', id),
  resetSessions: (id) => ipc.invoke('resetSessions', id),
  exportSpec: (chatId) => ipc.invoke('exportSpec', chatId),
  attachFiles: (paths) => ipc.invoke('attachFiles', paths),
  pickLooseFiles: () => ipc.invoke('pickLooseFiles'),
  stageImage: (input) => ipc.invoke('stageImage', input),
  stageImageFiles: (paths) => ipc.invoke('stageImageFiles', paths),
  pickImages: () => ipc.invoke('pickImages'),
  getFilePath: (file) => webUtils.getPathForFile(file),
  listSkills: () => ipc.invoke('listSkills'),
  loadSkill: (path) => ipc.invoke('loadSkill', path),
  usage: () => ipc.invoke('usage'),
  listen: (cb) => {
    const handler = (_: Electron.IpcRendererEvent, state: Parameters<typeof cb>[0]) => cb(state)
    ipc.on('state', handler)
    return () => {
      ipc.removeListener('state', handler)
    }
  },
}
contextBridge.exposeInMainWorld('majlis', bridge)
