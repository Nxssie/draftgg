import type { GameId, GamePlugin, RosterShape, ScoringRuleSet, StatsProvider } from "./domain";

/**
 * GameRegistry — central lookup for registered game plugins.
 * Plugins self-register at startup via `registry.register(plugin)`.
 * The core never imports game-specific code; it resolves plugins by ID.
 */
export class GameRegistry {
  private readonly plugins = new Map<GameId, GamePlugin>();

  register(plugin: GamePlugin): void {
    if (this.plugins.has(plugin.gameId)) {
      throw new Error(`Game plugin already registered: ${plugin.gameId}`);
    }
    this.plugins.set(plugin.gameId, plugin);
    console.log(`🎮 Game registered: ${plugin.name} (${plugin.gameId})`);
  }

  getPlugin(gameId: GameId): GamePlugin {
    const plugin = this.plugins.get(gameId);
    if (!plugin) throw new Error(`No plugin registered for game: ${gameId}`);
    return plugin;
  }

  getRosterShape(gameId: GameId): RosterShape {
    return this.getPlugin(gameId).rosterShape;
  }

  getRuleSet(gameId: GameId): Omit<ScoringRuleSet, "id" | "createdAt"> {
    return this.getPlugin(gameId).ruleSet;
  }

  getProviders(gameId: GameId): StatsProvider[] {
    return this.getPlugin(gameId).providers;
  }

  hasPlugin(gameId: GameId): boolean {
    return this.plugins.has(gameId);
  }

  listPlugins(): GamePlugin[] {
    return [...this.plugins.values()];
  }
}

export const registry = new GameRegistry();
