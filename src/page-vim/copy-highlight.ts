import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'

export let setCopyHighlight = StateEffect.define<readonly { from: number; to: number }[]>()
export let copyHighlight = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, transaction) => {
    if (transaction.docChanged) return Decoration.none
    for (let effect of transaction.effects) if (effect.is(setCopyHighlight)) {
      return Decoration.set(effect.value.filter(range => range.to > range.from).map(range => Decoration.mark({ class: 'bmux-vim-copy' }).range(range.from, range.to)), true)
    }
    return value
  },
  provide: field => EditorView.decorations.from(field),
})
