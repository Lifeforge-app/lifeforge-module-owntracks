import { createForgeContractBuilder } from '@lifeforge/server-utils'

import * as schema from './schema.drizzle'

export type OwntracksSchema = typeof schema

const forge = createForgeContractBuilder({ schema })

export default forge
