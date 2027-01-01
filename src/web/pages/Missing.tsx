import { House, MapPinOff, Search } from 'lucide-react'
import { navigation } from '@/lib/navigation'
import { Button } from '@/ui/Button'
import { EmptyState } from '@/ui/Feedback'

/** For addresses that lead nowhere. */
export default function Missing() {
  return (
    <div className="grid min-h-screen place-items-center">
      <EmptyState
        icon={MapPinOff}
        title="There is nothing at this address"
        ja="ページがありません"
        actions={
          <>
            <Button variant="primary" icon={House} onClick={() => navigation.replace({ page: 'home' })}>
              Go to Home
            </Button>
            <Button icon={Search} onClick={() => navigation.replace({ page: 'search', text: '' })}>
              Search
            </Button>
          </>
        }
      >
        The link may be old, or part of it got lost on the way.
      </EmptyState>
    </div>
  )
}
