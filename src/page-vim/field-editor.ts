import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { getCM, vim, Vim } from '@replit/codemirror-vim'
import { difference, fieldCaret, missing, partlyRendered, plainField, readField, relocate, renderField, replaceRich, selectField, setCaret, undoRich, writeField } from './field'
import type { TextField } from './field'

type Step = { before: string; after: string }
type Spot = { text: string; at: number }
type Engine = { view: EditorView; cm: NonNullable<ReturnType<typeof getCM>>; undo: Step[]; redo: Step[]; last?: string }
export type FieldSelected = { anchor: number; head: number; mode: 'v' | 'V' | '<C-v>' }
type Options = {
  // Text for p and P, or nothing to put back what was deleted last.
  paste: () => Promise<string | undefined>
  done: (field: TextField, offset: number) => void
  typing: () => void
  replay: (event: KeyboardEvent) => void
}

// Vim commands that change a field. A hidden editor with the field's exact text runs the command,
// and the field gets the same change through its own editing. Text is typed in the field itself.
export let createFieldEditor = (options: Options) => {
  let engines = new WeakMap<TextField, Engine>(), field: TextField, engine: Engine, holding = false
  let phase: 'idle' | 'command' | 'insert' = 'idle', locked = 0, waiting: KeyboardEvent[] = []
  // The field's text when the command began, and when typing began.
  let before: Spot = { text: '', at: 0 }, start: Spot & { from: number; same: boolean } = { text: '', at: 0, from: 0, same: true }
  // Where typing goes on. Pages can move the native caret once more after a change or after they get focus.
  let caret: Spot = { text: '', at: 0 }
  let command = '', visual = false, lastLine = false
  let text = () => engine.view.state.doc.toString()
  let cursor = () => engine.view.state.selection.main.head
  let press = (key: string) => Vim.handleKey(engine.cm, key, 'user')
  let load = (value: string) => { if (text() !== value) { let { from, to, insert } = difference(text(), value); engine.view.dispatch({ changes: { from, to, insert } }) } }
  let open = (target: TextField, at: number) => {
    field = target
    let value = readField(field), known = engines.get(field)
    if (!known) {
      let view = new EditorView({ state: EditorState.create({ doc: value, extensions: [vim()] }) })
      let cm = getCM(view)!
      // The editor is never shown, so its motions must not depend on layout.
      Object.assign(cm, {
        findPosV: (from: { line: number; ch: number }, amount: number) => ({ line: Math.max(0, Math.min(cm.lastLine(), from.line + amount)), ch: from.ch }),
        charCoords: () => ({ left: 0, top: 0, bottom: 0 }),
      })
      known = { view, cm, undo: [], redo: [] }
      engines.set(field, known)
    }
    engine = known
    if (engine.cm.state.vim?.insertMode) press('<Esc>')
    load(value)
    // What was typed or changed since the last command is one step to undo.
    if (engine.last !== undefined && engine.last !== value) { engine.undo.push({ before: engine.last, after: value }); engine.redo = [] }
    engine.view.dispatch({ selection: { anchor: Math.min(at, value.length) } })
    before = { text: value, at }
  }
  // The page may have split one command into several steps of its own. Goes on until the text is back.
  let seek = async (target: TextField, goal: string, redo: boolean) => {
    let steps = 0, text = readField(target), { from } = difference(text, goal), there = () => relocate(target, goal, from) !== undefined, most = partlyRendered(target) ? 4 : 50
    for (; steps < most && !there(); steps++) {
      await undoRich(target, redo)
      let next = readField(target)
      if (next === text) break
      text = next
    }
    if (there()) return true
    for (; steps > 0; steps--) await undoRich(target, !redo)
    return false
  }
  let record = () => {
    engine.last = readField(field)
    if (engine.last === before.text) return
    engine.undo.push({ before: before.text, after: engine.last }); engine.redo = []
    if (engine.undo.length > 200) engine.undo.shift()
  }
  let write = (next: string, at: number): boolean | Promise<boolean> => {
    let now = readField(field)
    if (next === now) return true
    if (plainField(field)) return writeField(field, next, { anchor: at, head: at })
    let { from, to, insert } = difference(now, next), { above, below, inside } = missing(field), several = now.slice(from, to).split('\n').length > 2, edge: 'start' | 'end' | undefined
    // Only a selection, dG and dgg may take lines along that are not rendered.
    if (!visual) {
      if (several) edge = below && to === now.length ? 'end' : above && !from ? 'start' : undefined
      if ((edge || inside.some(gap => from <= gap && to > gap)) && !/^\D*(G|gg)$/.test(command)) return false
    }
    return replaceRich(field, from, to, insert, edge)
  }
  let kept = () => holding && phase === 'insert' && readField(field) === caret.text
  let hold = (until = performance.now() + 300) => {
    if (!kept() || performance.now() > until) return
    if (fieldCaret(field) !== caret.at) setCaret(field, caret.at)
    requestAnimationFrame(() => hold(until))
  }
  let finish = (written: boolean, at: number) => {
    let engineAt = cursor()
    if (!written) { if (engine.cm.state.vim?.insertMode) press('<Esc>'); load(readField(field)); at = before.at }
    else at = relocate(field, text(), at) ?? fieldCaret(field) ?? at
    if (engine.cm.state.vim?.insertMode) {
      let now = readField(field)
      phase = 'insert'; start = { text: now, at, from: engineAt, same: now === text() }; caret = { text: now, at }
      field.focus({ preventScroll: true }); setCaret(field, at); holding = true; hold()
      options.typing()
      return
    }
    phase = 'idle'; record(); options.done(field, at)
  }
  let settle = () => {
    let { insertMode, visualMode, inputState: input } = engine.cm.state.vim!
    if (!insertMode && (input.operator || input.keyBuffer.length || input.prefixRepeat.length || input.registerName !== undefined)) return
    if (!insertMode && visualMode) press('<Esc>')
    let at = cursor(), written = write(text(), at)
    if (written instanceof Promise) hang(written.catch(() => false).then(result => finish(result, at)))
    else finish(written, at)
  }
  // Keys typed meanwhile wait for their turn. One step can start the next, as p reads the clipboard and then writes.
  let hang = (work: Promise<unknown>) => { locked++; void work.finally(() => { if (!--locked) drain() }) }
  let feed = (key: string) => {
    command += key
    let input = engine.cm.state.vim!.inputState
    if ('pP'.includes(key) && !input.operator && !input.keyBuffer.length && input.registerName === undefined) {
      hang(options.paste().catch(() => undefined).then(value => {
        if (value !== undefined) { let line = field instanceof HTMLInputElement; Vim.getRegisterController().getRegister('"').setText(line ? value.replace(/\n+$/, '') : value, !line && value.endsWith('\n')) }
        press(key); settle()
      }))
      return
    }
    let { doc, selection } = engine.view.state
    lastLine = doc.lineAt(selection.main.from).number === doc.lines
    // Searches would open a prompt for the hidden text.
    press('/?:'.includes(key) && input.operator ? '<Esc>' : key); settle()
  }
  let key = (event: KeyboardEvent) => {
    if (locked) { waiting.push(event); return }
    let name = Vim.vimKeyFromEvent(event, engine.cm.state.vim!)
    if (name) feed(name)
  }
  // Text for a key that was typed while an edit was on its way.
  let typed = ({ key, ctrlKey }: KeyboardEvent) => key.length === 1 && !ctrlKey ? key : key === 'Enter' && !(field instanceof HTMLInputElement) ? '\n' : key === 'Backspace' ? '\b' : ''
  // Website editors take the focus, the caret and text one step at a time.
  let type = async () => {
    await renderField()
    let insert = '', back = 0
    for (let next = typed(waiting[0]); next; next = waiting[0] ? typed(waiting[0]) : '') {
      waiting.shift()
      if (next !== '\b') insert += next
      else if (insert) insert = insert.slice(0, -1)
      else back++
    }
    let at = kept() ? caret.at : fieldCaret(field) ?? caret.at, from = Math.max(0, at - back)
    if (from === at && !insert) return
    if (!plainField(field)) { await replaceRich(field, from, at, insert); setCaret(field, from + insert.length) }
    else { if (from < at) selectField(field, { anchor: from, head: at }); document.execCommand(insert ? 'insertText' : 'delete', false, insert) }
    await renderField()
    caret = { text: readField(field), at: from + insert.length }; hold()
  }
  let drain = () => {
    while (waiting.length && !locked) {
      if (phase === 'insert' && typed(waiting[0])) { hang(type()); return }
      let event = waiting.shift()!
      if (phase === 'command') key(event)
      else options.replay(event)
    }
  }
  return {
    // Whether the running command began on the last line. The library's dd then takes the line end before it.
    lastLine: () => phase === 'command' && lastLine,
    busy: () => phase === 'command' || locked > 0,
    key,
    run: (target: TextField, from: number | FieldSelected, keys: string[]) => {
      let selected = typeof from === 'number' ? undefined : from
      open(target, selected ? selected.anchor : from as number); phase = 'command'
      visual = !!selected; command = keys.slice(0, -1).join('')
      if (selected) {
        let line = engine.view.state.doc.lineAt(Math.min(selected.head, text().length)), ch = selected.head - line.from
        for (let step of [selected.mode, ...String(line.number), 'G', '0', ...(ch ? [...String(ch), 'l'] : [])]) press(step)
      }
      for (let name of keys.slice(0, -1)) press(name)
      // The library's c takes the line end along when whole lines are selected; its R does not.
      feed(selected?.mode === 'V' && 'cs'.includes(keys.at(-1)!) ? 'R' : keys.at(-1)!)
    },
    // Leaves typing the way Escape leaves insert mode. Returns where the cursor goes.
    finish: (target: TextField) => {
      let now = readField(target), caret = fieldCaret(target) ?? 0, back = caret > 0 && now[caret - 1] !== '\n' ? caret - 1 : caret
      let typed = phase === 'insert' && target === field
      phase = 'idle'
      if (!typed) return back
      // Vim learns what was typed, so that . and counts repeat it.
      let head = start.text.slice(0, start.at), tail = start.text.slice(start.at), exact = now.startsWith(head) && now.length >= start.text.length && now.endsWith(tail)
      let context = head.slice(-200), begin = now.startsWith(head) ? start.at : context.trim() ? now.indexOf(context) + context.length : Infinity
      let added = exact ? now.slice(start.at, now.length - tail.length) : now.slice(begin, Math.max(begin, caret))
      engine.view.dispatch({ changes: { from: start.from, insert: added }, selection: { anchor: start.from + added.length }, userEvent: 'input.type' })
      press('<Esc>')
      let next = text(), at = cursor(), repeated = exact && start.same && next !== now
      if (repeated) { let written = write(next, at); if (written instanceof Promise) hang(written.then(() => options.done(target, at), () => undefined)) }
      record()
      return repeated ? at : back
    },
    revert: (target: TextField, at: number, redo: boolean, count: number) => {
      open(target, at)
      let known = engine, steps = redo ? known.redo : known.undo, others = redo ? known.undo : known.redo
      let turn = async () => {
        let step = steps.at(-1), { from } = difference(step?.before ?? '', step?.after ?? '')
        if (step && relocate(target, redo ? step.before : step.after, from) !== undefined) {
          let goal = redo ? step.after : step.before
          if (plainField(target) ? await writeField(target, goal, { anchor: from, head: from }) : await seek(target, goal, redo)) { others.push(steps.pop()!); return relocate(target, goal, from) ?? fieldCaret(target, true) }
        } else if (plainField(target)) return
        // Without a step of our own the page undoes what it knows.
        steps.length = 0
        await undoRich(target, redo)
        return fieldCaret(target, true)
      }
      hang((async () => {
        let place = at
        for (let step = 0; step < count; step++) place = await turn() ?? place
        known.last = readField(target)
        options.done(target, place)
      })())
    },
    loose: () => { holding = false },
    // Forgets a command that waits for more keys, or typing that ended in another way. Returns whether there was one.
    drop: () => {
      if (locked || phase === 'idle') return false
      phase = 'idle'; press('<Esc>')
      return true
    },
  }
}
