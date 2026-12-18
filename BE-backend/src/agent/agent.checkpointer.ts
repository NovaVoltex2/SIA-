import { MongoDBSaver } from '@langchain/langgraph-checkpoint-mongodb';
import { Logger, type Provider } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

export const AGENT_CHECKPOINTER = Symbol('AGENT_CHECKPOINTER');

/** Paused threads (a consent or staff approval) expire after this much inactivity. */
const CHECKPOINT_TTL_SECONDS = 90 * 24 * 60 * 60;

/**
 * LangGraph's MongoDB checkpointer on the app's own connection: `agent_checkpoints` and
 * `agent_checkpoint_writes`, with TTL indexes. State holds redacted text and ids only.
 */
export const agentCheckpointerProvider: Provider = {
  provide: AGENT_CHECKPOINTER,
  inject: [getConnectionToken()],
  useFactory: async (connection: Connection) => {
    const saver = new MongoDBSaver({
      client: connection.getClient() as never,
      dbName: connection.db!.databaseName,
      checkpointCollectionName: 'agent_checkpoints',
      checkpointWritesCollectionName: 'agent_checkpoint_writes',
      ttl: CHECKPOINT_TTL_SECONDS,
    });
    const errors = await saver.setup();
    for (const error of errors) new Logger('AgentCheckpointer').warn(`Index setup: ${error.message}`);
    return saver;
  },
};
