import { useCallback, useEffect } from 'react'

import { APIError, type SocketEvent, useSocketContext } from '@lifeforge/api'
import { useModuleTranslation } from '@lifeforge/localization'
import { toast } from '@lifeforge/ui'

import {
  clearTimelapseJob,
  updateTimelapseJob,
  useTimelapseJobId,
  useTimelapseJobStatus
} from '@/jobs/timelapseJob'
import { forgeAPI } from '@/manifest'

const STATUS_POLL_INTERVAL = 10_000

export default function useTimelapseJob() {
  const socket = useSocketContext()
  const { t } = useModuleTranslation()
  const jobId = useTimelapseJobId()
  const status = useTimelapseJobStatus()

  const syncStatus = useCallback(
    async (id: string) => {
      try {
        const result = await forgeAPI.timelapse.status
          .input({ jobId: id })
          .query()

        if (result.status === 'completed') {
          updateTimelapseJob({ status: 'completed', progress: 100 })

          return
        }

        if (result.status === 'failed') {
          toast.error(result.error || t('timelapse.error'))
          clearTimelapseJob()

          return
        }

        updateTimelapseJob({
          status: 'running',
          progress: result.progress
        })
      } catch (error) {
        if (error instanceof APIError && error.status === 404) {
          clearTimelapseJob()
        }
      }
    },
    [t]
  )

  useEffect(() => {
    if (!jobId) {
      return
    }

    void syncStatus(jobId)
  }, [jobId, syncStatus])

  useEffect(() => {
    if (!jobId || status !== 'running') {
      return
    }

    const interval = setInterval(() => {
      void syncStatus(jobId)
    }, STATUS_POLL_INTERVAL)

    return () => {
      clearInterval(interval)
    }
  }, [jobId, status, syncStatus])

  useEffect(() => {
    if (!jobId) {
      return
    }

    function handleTaskUpdate(event: SocketEvent<{ jobId?: string }, number>) {
      if (event.data?.jobId !== jobId) {
        return
      }

      if (event.status === 'completed') {
        updateTimelapseJob({ status: 'completed', progress: 100 })

        return
      }

      if (event.status === 'failed') {
        toast.error(event.error || t('timelapse.error'))
        clearTimelapseJob()

        return
      }

      if (typeof event.progress === 'number') {
        updateTimelapseJob({
          status: 'running',
          progress: event.progress
        })
      }
    }

    socket.on('taskPoolUpdate', handleTaskUpdate)

    return () => {
      socket.off('taskPoolUpdate', handleTaskUpdate)
    }
  }, [jobId, socket, t])
}
