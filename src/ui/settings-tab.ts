/**
 * 插件设置页：只有行为开关，没有类型管理。
 *
 * 类型与字段策略归各类型插件自己；本插件只管 note 类型的字段。
 */
import { type App, PluginSettingTab, Setting, type Plugin } from "obsidian";
import type { PluginData } from "../settings.ts";

interface SettingsHost extends Plugin {
  getPluginData(): PluginData;
  savePluginData(): Promise<boolean>;
  onConfigChanged(): void;
}

export class SettingsTab extends PluginSettingTab {
  private readonly host: SettingsHost;

  constructor(app: App, plugin: SettingsHost) {
    super(app, plugin);
    this.host = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const data = this.host.getPluginData();

    new Setting(containerEl)
      .setName("Note Frontmatter Manager")
      .setHeading()
      .setDesc(
        "管理 note 类型笔记的前置属性：type、id、aliases、tags、ctime、mtime、committed。" +
          "type 与 id 是准则规定的必备字段；其他类型（如 card）由各自的插件负责。",
      );

    new Setting(containerEl).setName("行为").setHeading();

    new Setting(containerEl)
      .setName("自动标记未确认变更")
      .setDesc(
        "笔记发生真实变更时把 committed 置为 false。关闭后本插件不再自动写这个字段（仅用于调试）。",
      )
      .addToggle((toggle) =>
        toggle.setValue(data.settings.autoMarkDirty).onChange(async (value) => {
          data.settings.autoMarkDirty = value;
          await this.save();
        }),
      );

    new Setting(containerEl)
      .setName("事件防抖（毫秒）")
      .setDesc("合并密集事件，避免一次编辑触发多次评估（默认 800）。")
      .addText((text) =>
        text
          .setValue(String(data.settings.debounceMs))
          .setPlaceholder("800")
          .onChange(async (value) => {
            const parsed = Number.parseInt(value, 10);
            if (!Number.isFinite(parsed) || parsed < 0 || parsed > 60_000) return;
            data.settings.debounceMs = parsed;
            await this.save();
          }),
      );
  }

  private async save(): Promise<void> {
    await this.host.savePluginData();
    this.host.onConfigChanged();
  }
}
