import { ArchiveRestore } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import { APP_NAME } from '@shared/app-info'
import { Logo } from '@/components/Logo'
import { call } from '@/lib/api'
import { report } from '@/lib/toast'
import { Button } from '@/ui/Button'
import { Ja } from '@/ui/Dialog'
import { MakerFields, ProfileCard, useMaker } from './Maker'

/** The first thing a new reader sees. It fills the window until there is a profile, then makes way for Home. */
export default function NewProfile() {
  const maker = useMaker()
  const [restoring, setRestoring] = useState(false)

  const restore = async () => {
    setRestoring(true)
    await report(call('backup.restore', { file: null }))
    setRestoring(false)
  }

  return (
    <motion.main exit={{ opacity: 0, pointerEvents: 'none' }} transition={{ duration: 0.3 }} className="fixed inset-0 z-50 flex flex-col bg-bg">
      {/* In the same place as in the sidebar, so it stays put when that takes over. */}
      <header className="drag flex h-(--k-topbar) shrink-0 items-center gap-2.5 pl-5">
        <Logo size={28} className="shrink-0" />
        <span className="text-[1.0625rem] font-semibold tracking-tight">{APP_NAME}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <form
          onSubmit={maker.save}
          className="mx-auto grid min-h-full max-w-5xl grid-cols-[minmax(0,1fr)_18rem] content-center items-start gap-x-10 px-10 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-x-16 lg:px-12"
        >
          <div>
            <h1 className="flex items-baseline gap-3 text-[2rem] leading-tight font-semibold tracking-tight">
              Welcome to {APP_NAME} <Ja>ようこそ</Ja>
            </h1>
            <p className="mt-2 mb-6 max-w-md text-sm leading-relaxed text-muted">
              Make your profile to get started. Only the name is needed, and you can change everything later. It stays on this computer.
            </p>
            <MakerFields maker={maker} />
          </div>
          <ProfileCard maker={maker} className="mt-2" />
          {/* Stays in view when the window is too low for the whole form. */}
          <footer className="sticky bottom-0 col-span-2 flex items-center gap-4 bg-linear-to-t from-bg from-75% to-transparent pt-7 pb-7">
            <Button variant="primary" size="lg" disabled={restoring || maker.choosing} onClick={maker.save}>
              Start reading
            </Button>
            <Button variant="ghost" size="lg" icon={ArchiveRestore} busy={restoring} onClick={() => void restore()}>
              Restore a backup
            </Button>
          </footer>
          <button type="submit" hidden />
        </form>
      </div>
    </motion.main>
  )
}
