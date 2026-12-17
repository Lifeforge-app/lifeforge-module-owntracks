export type EndpointLocationsList_OutputOK = {
  id: string;
  type: string;
  message_id: string;
  topic: string;
  qos: number;
  retained: boolean;
  created_at: number;
  source: string;
  batt: number;
  bs: number;
  acc: number;
  vac: number;
  lat: number;
  lon: number;
  alt: number;
  cog: number;
  rad: number;
  vel: number;
  p: number;
  t: string;
  tst: number;
  m: number;
  conn: string;
  poi: string;
  image: string;
  imagename: string;
  tag: string;
  inregions: string[];
  inrids: string[];
  motionactivities: string[];
  bssid: string;
  ssid: string;
  tid: string;
  created: string;
  updated: string;
}[];

export interface Contract {
  locations: {
    image: EndpointLocationsImage;
    list: EndpointLocationsList;
    range: EndpointLocationsRange;
    track: EndpointLocationsTrack;
  };
  timelapse: {
    googleTilesAvailable: EndpointTimelapseGoogleTilesAvailable;
    result: EndpointTimelapseResult;
    start: EndpointTimelapseStart;
    status: EndpointTimelapseStatus;
  };
}
export interface EndpointLocationsImage {
  method: "get";
  input: {
    query?: EndpointLocationsImage_InputQuery;
  };
  output: any;
  media: null;
}
export interface EndpointLocationsImage_InputQuery {
  date?: string;
}
export interface EndpointLocationsList {
  method: "get";
  input: {
    query?: EndpointLocationsList_InputQuery;
  };
  output: {
    OK: EndpointLocationsList_OutputOK;
  };
  media: null;
}
export interface EndpointLocationsList_InputQuery {
  date: string;
}
export interface EndpointLocationsRange {
  method: "get";
  input: {};
  output: {
    OK: EndpointLocationsRange_OutputOK;
  };
  media: null;
}
export interface EndpointLocationsRange_OutputOK {
  first: number;
  last: number;
}
export interface EndpointLocationsTrack {
  method: "post";
  input: {
    body?: EndpointLocationsTrack_InputBody;
  };
  output: any;
  media: null;
}
export interface EndpointLocationsTrack_InputBody {
  message_id?: string;
  topic?: string;
  qos?: number;
  retained?: boolean;
  created_at?: number;
  source?: string;
  batt?: number;
  bs?: number;
  acc?: number;
  vac?: number;
  lat?: number;
  lon?: number;
  alt?: number;
  cog?: number;
  rad?: number;
  vel?: number;
  p?: number;
  t?: string;
  tst?: number;
  m?: number;
  conn?: string;
  poi?: string;
  image?: string;
  imagename?: string;
  tag?: string;
  inregions?: string[];
  inrids?: string[];
  motionactivities?: string[];
  tid?: string;
  _type?: string;
  _id?: string;
  SSID?: string;
  BSSID?: string;
}
export interface EndpointTimelapseGoogleTilesAvailable {
  method: "get";
  input: {};
  output: {
    OK: EndpointTimelapseGoogleTilesAvailable_OutputOK;
  };
  media: null;
}
export interface EndpointTimelapseGoogleTilesAvailable_OutputOK {
  available: boolean;
  satelliteAvailable: boolean;
}
export interface EndpointTimelapseResult {
  method: "get";
  input: {
    query?: EndpointTimelapseResult_InputQuery;
  };
  output: any;
  media: null;
}
export interface EndpointTimelapseResult_InputQuery {
  jobId: string;
}
export interface EndpointTimelapseStart {
  method: "post";
  input: {
    body?: EndpointTimelapseStart_InputBody;
  };
  output: any;
  media: null;
}
export interface EndpointTimelapseStart_InputBody {
  from: string;
  to: string;
  jobId: string;
  provider?: "openfreemap" | "google" | "google-satellite";
  theme?: "light" | "dark";
  color?: string;
}
export interface EndpointTimelapseStatus {
  method: "get";
  input: {
    query?: EndpointTimelapseStatus_InputQuery;
  };
  output: {
    OK: EndpointTimelapseStatus_OutputOK;
  };
  media: null;
}
export interface EndpointTimelapseStatus_InputQuery {
  jobId: string;
}
export interface EndpointTimelapseStatus_OutputOK {
  status: "running" | "completed" | "failed";
  progress: number;
  error?: string;
}
