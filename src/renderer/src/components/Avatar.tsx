import type { Profile } from '@shared/types'
import { cn } from '@/lib/cn'

const characters = new Intl.Segmenter()

/** The first character as people see it. A flag or another combined emoji is several to a computer. */
const initial = (name: string): string => [...characters.segment(name.trim())][0]?.segment.toUpperCase() ?? '黒'

/** The profile picture, or the first letter of the name until one is chosen. */
export function Avatar({ profile, size, className }: { profile: Pick<Profile, 'avatar' | 'username'>; size: number; className?: string }) {
  return (
    <span
      className={cn('grid shrink-0 place-items-center overflow-hidden rounded-full bg-accent font-semibold text-on-accent', className)}
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {profile.avatar ? <img src={profile.avatar} alt="" className="size-full object-cover" draggable={false} /> : initial(profile.username)}
    </span>
  )
}
