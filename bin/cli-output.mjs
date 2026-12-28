// Project CLI results only. Raw RPC, errors and page data retain their wire format.
let paneSummary = ({ id, profileId, title, url, runtimeState, muted, keepAlive }) =>
  ({ id, profileId, title, url, runtimeState, muted, keepAlive })

let windowSummary = ({ id, name, number, locked, panes }) =>
  ({ id, name, number, locked, panes: panes.map(paneSummary) })

let createdPane = ({ id, profileId, muted, agentId, agentName, agentPurpose }) =>
  ({ id, profileId, muted, agentId, agentName, agentPurpose })

export let briefResult = (method, result) => {
  switch (method) {
    case 'profile.list':
      return result.map(({ id, name, background }) => ({ id, name, background }))
    case 'profile.delete':
      return { id: result.id, name: result.name }
    case 'list-sessions':
      return result.map(({ id, name, defaultProfileId, windows }) =>
        ({ id, name, defaultProfileId, windowCount: windows.length }))
    case 'list-windows':
      return result.map(windowSummary)
    case 'list-panes':
      return result.map(paneSummary)
    case 'new-session': {
      let window = result.windows[0]
      let pane = createdPane(window.panes[0])
      return { id: result.id, name: result.name, pane: pane.id, windows: [{ id: window.id, panes: [pane] }] }
    }
    case 'new-window': {
      let pane = createdPane(result.panes[0])
      return { id: result.id, name: result.name, pane: pane.id, panes: [pane] }
    }
    case 'split-window':
    case 'new-pane':
      return createdPane(result)
    default:
      return result
  }
}
