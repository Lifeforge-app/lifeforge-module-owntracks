import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import z from 'zod'

import { APIError } from '@lifeforge/api'
import { useModuleTranslation } from '@lifeforge/localization'
import {
  Alert,
  Box,
  Button,
  ColorField,
  DateField,
  Flex,
  ListboxField,
  ModalHeader,
  Stack,
  SwitchField,
  Text,
  Transition,
  toast,
  usePersonalization
} from '@lifeforge/ui'

import {
  clearTimelapseJob,
  setTimelapseJob,
  useTimelapseJobState
} from '@/jobs/timelapseJob'
import { forgeAPI } from '@/manifest'

const schema = z.object({
  from: z.date(),
  to: z.date(),
  provider: z.enum(['openfreemap', 'google', 'google-satellite']),
  dark: z.boolean(),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/)
})

type FormValues = z.infer<typeof schema>
type MapProvider = FormValues['provider']

function TimelapseExportModal({
  data: { defaultDate, firstTst, lastTst },
  onClose
}: {
  data: {
    defaultDate: string
    firstTst: number
    lastTst: number
  }
  onClose: () => void
}) {
  const { t } = useModuleTranslation()
  const { derivedTheme, derivedThemeColor } = usePersonalization()
  const job = useTimelapseJobState()

  const minDate = firstTst ? dayjs.unix(firstTst).startOf('day') : null
  const maxDate = lastTst ? dayjs.unix(lastTst).startOf('day') : null

  const initialDate = (() => {
    let value = dayjs(defaultDate)

    if (minDate?.isAfter(value, 'day')) {
      value = minDate
    }

    if (maxDate?.isBefore(value, 'day')) {
      value = maxDate
    }

    return value
  })()

  const form = useForm<FormValues>({
    defaultValues: {
      from: initialDate.startOf('day').toDate(),
      to: initialDate.endOf('day').toDate(),
      provider: 'openfreemap',
      dark: derivedTheme === 'dark',
      accent: derivedThemeColor
    },
    resolver: zodResolver(schema)
  })

  const [starting, setStarting] = useState(false)
  const [downloading, setDownloading] = useState(false)

  const googleAvailabilityQuery = useQuery(
    forgeAPI.timelapse.googleTilesAvailable.queryOptions({
      refetchOnMount: 'always',
      staleTime: 0
    })
  )
  const googleAvailable = googleAvailabilityQuery.data?.available ?? false
  const googleSatelliteAvailable =
    googleAvailabilityQuery.data?.satelliteAvailable ?? false

  const providerOptions: Array<{
    value: MapProvider
    text: string
    icon: string
    disabled?: boolean
  }> = [
    {
      value: 'openfreemap',
      text: t('timelapse.providers.openfreemap'),
      icon: 'tabler:world'
    },
    {
      value: 'google',
      text: t('timelapse.providers.google'),
      icon: 'tabler:brand-google',
      disabled: !googleAvailable
    },
    {
      value: 'google-satellite',
      text: t('timelapse.providers.googleSatellite'),
      icon: 'tabler:satellite',
      disabled: !googleSatelliteAvailable
    }
  ]

  const from = form.watch('from')
  const to = form.watch('to')
  const spanDays = Math.max(
    1,
    Math.round(
      dayjs(to).endOf('day').diff(dayjs(from).startOf('day'), 'day', true)
    )
  )
  const estimatedDuration = Math.min(
    300,
    Math.max(10, Math.round((spanDays / 30) * 60))
  )

  useEffect(() => {
    const provider = form.getValues('provider')

    if (provider === 'google' && !googleAvailable) {
      form.setValue('provider', 'openfreemap')
    }

    if (provider === 'google-satellite' && !googleSatelliteAvailable) {
      form.setValue('provider', 'openfreemap')
    }
  }, [googleAvailable, googleSatelliteAvailable, form])

  async function handleStart(values: FormValues) {
    if (job) {
      return
    }

    if (!dayjs(values.to).isAfter(values.from)) {
      toast.error(t('timelapse.invalidRange'))

      return
    }

    const jobId =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`

    setStarting(true)

    try {
      await forgeAPI.timelapse.start.mutateRaw({
        from: dayjs(values.from).startOf('day').toISOString(),
        to: dayjs(values.to).endOf('day').toISOString(),
        jobId,
        provider: values.provider,
        theme: values.dark ? 'dark' : 'light',
        color: values.accent
      })

      setTimelapseJob({
        jobId,
        status: 'running',
        progress: 0,
        fileName: `owntracks-timelapse-${dayjs(values.from).format('YYYYMMDD')}-${dayjs(values.to).format('YYYYMMDD')}.mp4`,
        startedAt: Date.now()
      })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('timelapse.error')
      )
    } finally {
      setStarting(false)
    }
  }

  async function handleDownload() {
    if (!job) {
      return
    }

    setDownloading(true)

    try {
      const response = await forgeAPI.timelapse.result
        .input({ jobId: job.jobId })
        .queryRaw({ timeout: 0 })

      const blob =
        response instanceof Blob
          ? response
          : new Blob([response as BlobPart], { type: 'video/mp4' })

      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')

      link.href = url
      link.download = job.fileName
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)

      toast.success(t('timelapse.success'))
      clearTimelapseJob()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('timelapse.error')
      )

      if (error instanceof APIError && error.status === 404) {
        clearTimelapseJob()
      }
    } finally {
      setDownloading(false)
    }
  }

  const isBusy = !!job || starting

  return (
    <Box minWidth={{ base: '90vw', sm: '480px' }}>
      <ModalHeader icon="tabler:movie" title="timelapse" onClose={onClose} />
      <Stack gap="md">
        <DateField
          control={form.control}
          disabled={isBusy}
          endDate={maxDate?.toDate()}
          icon="tabler:calendar-event"
          label="start"
          name="from"
          startDate={minDate?.toDate()}
        />
        <DateField
          control={form.control}
          disabled={isBusy}
          endDate={maxDate?.toDate()}
          icon="tabler:calendar-event"
          label="end"
          name="to"
          startDate={minDate?.toDate()}
        />
        <ListboxField
          control={form.control}
          disabled={isBusy}
          icon="tabler:map"
          label="mapProvider"
          name="provider"
          options={providerOptions}
        />
        <SwitchField
          control={form.control}
          disabled={isBusy}
          icon="tabler:moon"
          label="darkTheme"
          name="dark"
        />
        <ColorField
          control={form.control}
          disabled={isBusy}
          icon="tabler:palette"
          label="accentColor"
          name="accent"
        />
        <Alert type="note">
          {`${t('timelapse.estimated')}: ~${estimatedDuration}s. ${t('timelapse.hint')} ${t('timelapse.backgroundHint')}`}
        </Alert>
        {job ? (
          <Stack gap="sm">
            <Flex align="center" justify="between">
              <Text color="muted" size="sm">
                {job.status === 'completed'
                  ? t('timelapse.readyToDownload')
                  : t('timelapse.rendering')}
              </Text>
              <Text size="sm" weight="medium">
                {Math.round(job.progress)}%
              </Text>
            </Flex>
            <Box
              bg={{ base: 'bg-200', dark: 'bg-800' }}
              height="8px"
              overflow="hidden"
              r="full"
            >
              <Transition duration="150ms" property="width">
                <Box
                  bg="custom-500"
                  height="100%"
                  style={{ width: `${job.progress}%` }}
                />
              </Transition>
            </Box>
            {job.status === 'completed' && (
              <Button
                icon="tabler:download"
                loading={downloading}
                onClick={handleDownload}
              >
                timelapse.download
              </Button>
            )}
          </Stack>
        ) : (
          <Button
            icon="tabler:movie"
            loading={starting}
            onClick={form.handleSubmit(handleStart)}
          >
            timelapse.generate
          </Button>
        )}
      </Stack>
    </Box>
  )
}

export default TimelapseExportModal
