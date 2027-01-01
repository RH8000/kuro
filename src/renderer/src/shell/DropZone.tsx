import { bridge } from '@bridge'
import { FileDown } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { openDialog } from '@/lib/dialogs'

/** Files and links can be dropped anywhere in the window. */
export function DropZone() {
  const [over, setOver] = useState(false)

  useEffect(() => {
    // Entering a child fires "leave" on its parent, so the two have to be counted.
    let depth = 0
    const accepts = (event: DragEvent) => {
      const types = event.dataTransfer?.types ?? []
      return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/plain')
    }
    // Dragging something that is already in the page, such as a card, is not an import.
    let internal = false
    const onStart = () => {
      internal = true
    }
    const onEnd = () => {
      internal = false
    }
    const onEnter = (event: DragEvent) => {
      if (internal || !accepts(event)) return
      depth += 1
      setOver(true)
    }
    const onLeave = () => {
      if (internal) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setOver(false)
    }
    const onOver = (event: DragEvent) => {
      if (internal) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = accepts(event) ? 'copy' : 'none'
    }
    const onDrop = (event: DragEvent) => {
      if (internal) return
      event.preventDefault()
      depth = 0
      setOver(false)
      const { dataTransfer } = event
      if (!dataTransfer) return
      const [only] = dataTransfer.files
      if (only && dataTransfer.files.length === 1 && /\.json$/i.test(only.name)) {
        // The start of a file that is far too large to be a source is enough to say so.
        void only
          .slice(0, 250_000)
          .text()
          .then((text) => openDialog({ kind: 'source', text }))
        return
      }
      const paths = bridge.pathsForFiles([...dataTransfer.files])
      if (paths.length) {
        openDialog({ kind: 'import', tab: 'files', paths })
        return
      }
      const text = dataTransfer.getData('text/uri-list') || dataTransfer.getData('text/plain')
      if (text.trim()) openDialog({ kind: 'import', tab: 'url', text })
    }
    window.addEventListener('dragstart', onStart)
    window.addEventListener('dragend', onEnd)
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('dragover', onOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragstart', onStart)
      window.removeEventListener('dragend', onEnd)
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  return (
    <AnimatePresence>
      {over && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          className="pointer-events-none fixed inset-0 z-110 grid place-items-center bg-bg/80 p-6 backdrop-blur-md"
        >
          <div className="grid size-full place-items-center rounded-3xl border-2 border-dashed border-accent-soft/60">
            <div className="text-center">
              <FileDown size={44} strokeWidth={1.5} className="mx-auto text-accent-text" />
              <p className="mt-4 text-xl font-semibold tracking-tight">Drop to import</p>
              <p className="mt-1 text-sm text-muted">CBZ, CBR, ZIP, PDF, pictures, folders, a source file, or a link from your browser</p>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
