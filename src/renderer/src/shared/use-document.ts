import { useRef, useState } from 'react'
import type { AppSnapshot, DocumentContent, OverlaySnapshot } from '../../../shared/contracts'

// Metadata and content have separate IPC channels. Publish a complete pair,
// whichever arrives first, and keep the previous pair visible while waiting.
export function useDocumentPair<S extends AppSnapshot | OverlaySnapshot>() {
  const latest = useRef<S | null>(null)
  const body = useRef<DocumentContent | null>(null)
  const [pair, setPair] = useState<{ snapshot: S | null; documentContent: DocumentContent | null }>({
    snapshot: null,
    documentContent: null,
  })
  function publish() {
    const snapshot = latest.current
    if (!snapshot) return
    const meta =
      'activeDocumentMeta' in snapshot
        ? snapshot.activeDocumentMeta
        : snapshot.documents.find((item) => item.id === snapshot.activeDocumentId)
    if (meta && (body.current?.id !== meta.id || body.current.revision !== meta.revision)) return
    setPair({ snapshot, documentContent: meta ? body.current : null })
  }
  function setSnapshot(snapshot: S) {
    latest.current = snapshot
    publish()
  }
  function setDocumentContent(value: DocumentContent | null) {
    body.current = value
    publish()
  }
  function onProgress(scrollPosition: number) {
    if (latest.current) setSnapshot({ ...latest.current, scrollPosition })
  }
  return { ...pair, setSnapshot, setDocumentContent, onProgress }
}
