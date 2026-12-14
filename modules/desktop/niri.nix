# Niri — прокручиваемый тайловый композитор
{ pkgs, lib, ... }:
{
  # Включает Niri и базовые компоненты (порталы и т.д.)
  programs.niri.enable = true;

  # Niri автоматически появляется как отдельная сессия в GDM,
  # который уже включён в modules/desktop/gnome.nix.
  # Если нужно сделать Niri сессией по умолчанию:
  # services.displayManager.defaultSession = "niri";

  # Портал для выбора файлов (часто требуется для приложений)
  xdg.portal = {
    enable = true;
    extraPortals = with pkgs; [
      xdg-desktop-portal-gtk
      xdg-desktop-portal-gnome
    ];
    config.niri = {
      default = [ "gnome" "gtk" ];
      "org.freedesktop.impl.portal.FileChooser" = [ "gtk" ];
    };
  };
}
