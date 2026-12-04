import { logger } from '@papi/backend';

export async function activate() {
  logger.debug('PTXprint is activating!');
}

export async function deactivate() {
  logger.debug('PTXprint is deactivating!');
  return true;
}
