import { useSyncExternalStore } from 'react'

export interface TimelapseJobState {
  jobId: string
  status: 'running' | 'completed' | 'failed'
  progress: number
  error?: string
  fileName: string
  startedAt: number
}

const STORAGE_KEY = 'owntracks:timelapse:job'

const listeners = new Set<() => void>()

function readStorage(): TimelapseJobState | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null
    }

    const raw = localStorage.getItem(STORAGE_KEY)

    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw) as TimelapseJobState | null

    if (!parsed || typeof parsed.jobId !== 'string') {
      return null
    }

    return parsed
  } catch {
    return null
  }
}

let state: TimelapseJobState | null = readStorage()

function persist(): void {
  try {
    if (typeof localStorage === 'undefined') {
      return
    }

    if (state) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } else {
      localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // Ignore storage failures (private mode, quota).
  }
}

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function getTimelapseJob(): TimelapseJobState | null {
  return state
}

export function subscribeTimelapseJob(listener: () => void): () => void {
  listeners.add(listener)

  return () => {
    listeners.delete(listener)
  }
}

export function setTimelapseJob(job: TimelapseJobState): void {
  state = job
  persist()
  emit()
}

export function updateTimelapseJob(
  updates: Partial<TimelapseJobState>
): void {
  if (!state) {
    return
  }

  state = { ...state, ...updates }
  persist()
  emit()
}

export function clearTimelapseJob(): void {
  state = null
  persist()
  emit()
}

export function useTimelapseJobState(): TimelapseJobState | null {
  return useSyncExternalStore(
    subscribeTimelapseJob,
    getTimelapseJob,
    () => null
  )
}

export function useTimelapseJobId(): string | null {
  return useSyncExternalStore(
    subscribeTimelapseJob,
    () => state?.jobId ?? null,
    () => null
  )
}

export function useTimelapseJobStatus(): TimelapseJobState['status'] | null {
  return useSyncExternalStore(
    subscribeTimelapseJob,
    () => state?.status ?? null,
    () => null
  )
}
