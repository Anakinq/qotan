/**
 * Channel registry — the single place the pipeline asks for an adapter.
 * The AI service never references a concrete channel.
 *
 * 4.4A defines the ChannelAdapter contract only; provider adapters register
 * themselves here in 4.4B. The registry is deliberately provider-agnostic.
 */

import type { ChannelAdapter, ChannelType } from './types'

const registry = new Map<ChannelType, ChannelAdapter>()

export function registerChannel(adapter: ChannelAdapter): void {
  registry.set(adapter.channel, adapter)
}

export function getChannel(channel: ChannelType): ChannelAdapter {
  const adapter = registry.get(channel)
  if (!adapter) {
    throw new Error(`No channel adapter registered for "${channel}".`)
  }
  return adapter
}

export function isRegisteredChannel(channel: string): channel is ChannelType {
  return registry.has(channel as ChannelType)
}

export function listRegisteredChannels(): ChannelType[] {
  return [...registry.keys()]
}

/** Test helper only — never call this in production code paths. */
export function clearChannelRegistry(): void {
  registry.clear()
}
