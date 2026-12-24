# GTK3-приложения и порталы берут тему из gsettings, а home-manager
# пишет только settings.ini — ключа gtk-theme в dconf нет, отсюда
# светлый Adwaita. Значение берём из gtk.theme.name, чтобы не разъезжалось.
# Остальные ключи интерфейса (курсор, цветовая схема, шрифт) — общие для
# всех DE, перенесены из прежнего home/kasiro/desktop/gnome/interface.nix.
{ config, lib, ... }:
let
  theme = import ../../../../themes/kasiro/theme.nix;
in
{
  dconf.settings."org/gnome/desktop/interface" = {
    gtk-theme = config.gtk.theme.name;
    cursor-theme = theme.cursorTheme;
    cursor-size = lib.gvariant.mkInt32 theme.cursorSize;
    accent-color = theme.accent-color;
    color-scheme = theme.color-scheme;
    monospace-font-name = theme.font;
  };
}
