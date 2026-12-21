export const MEDIA_DIMENSION_CHANNELS = {
  probe: 'inkiva:media-probe-dimension',
  record: 'inkiva:media-record-dimension'
} as const

export interface MediaDimension {
  readonly width: number
  readonly height: number
}

export interface MediaProbeRequest {
  readonly source: string
  readonly isRemote?: boolean
}

export interface MediaRecordRequest {
  readonly url: string
  readonly width: number
  readonly height: number
}

export interface MediaDimensionPreloadApi {
  probeDimension: (req: MediaProbeRequest) => Promise<MediaDimension | null>
  recordDimension: (req: MediaRecordRequest) => Promise<void>
}
