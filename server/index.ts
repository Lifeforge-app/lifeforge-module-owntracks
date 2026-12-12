import { forgeRouter, writeContractFileToClient } from '@lifeforge/server-utils'

import * as locationsRoutes from './routes/locations'
import * as timelapseRoutes from './routes/timelapse'

const routes = forgeRouter({
  locations: locationsRoutes,
  timelapse: timelapseRoutes
})

writeContractFileToClient(routes, import.meta.dirname)

export default routes
