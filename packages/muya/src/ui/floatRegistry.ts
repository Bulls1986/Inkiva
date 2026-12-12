export interface IFloatToolPluginInstance {
    hide?: () => void;
    destroy?: () => void;
    [key: string]: unknown;
}

export interface IFloatToolDescriptor<T extends IFloatToolPluginInstance = IFloatToolPluginInstance> {
    pluginName: string;
    create: (owner: unknown) => T;
}

/**
 * Instance-scoped float tool registry (Seam 2), decoupling float tool lifecycle
 * from global static singletons so multiple Muya instances stay isolated.
 */
export class FloatToolRegistry {
    private readonly _instances = new Map<string, IFloatToolPluginInstance>();
    private readonly _descriptors = new Map<string, IFloatToolDescriptor>();

    registerDescriptor(descriptor: IFloatToolDescriptor): void {
        this._descriptors.set(descriptor.pluginName, descriptor);
    }

    hasDescriptor(pluginName: string): boolean {
        return this._descriptors.has(pluginName);
    }

    listDescriptors(): IFloatToolDescriptor[] {
        return Array.from(this._descriptors.values());
    }

    mount(pluginName: string, instance: IFloatToolPluginInstance): void {
        this._instances.set(pluginName, instance);
    }

    has(pluginName: string): boolean {
        return this._instances.has(pluginName);
    }

    get<T extends IFloatToolPluginInstance = IFloatToolPluginInstance>(pluginName: string): T | undefined {
        return this._instances.get(pluginName) as T | undefined;
    }

    listNames(): string[] {
        return Array.from(this._instances.keys());
    }

    values(): IFloatToolPluginInstance[] {
        return Array.from(this._instances.values());
    }

    toRecord(): Record<string, IFloatToolPluginInstance> {
        return Object.fromEntries(this._instances.entries());
    }

    hideAll(): void {
        for (const plugin of this._instances.values()) {
            plugin.hide?.();
        }
    }

    destroyAll(): void {
        for (const plugin of this._instances.values()) {
            if (typeof plugin.destroy === 'function') {
                plugin.destroy();
            }
        }
        this._instances.clear();
    }
}
