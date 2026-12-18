{
  pkgs,
  inputs,
  ...
}:
{
  imports = [
    ../common
    inputs.hyprstack.homeManagerModules.default
  ];

  home.username = "hyprstack";

  # Оболочка Hyprstack: свой Hyprland-конфиг (симлинк в store) + hyprstack/hypr-user.lua
  programs.hyprstack.enable = true;

  # Портал hyprstack — только в этом профиле
  xdg.portal = {
    enable = true;
    extraPortals = [ inputs.hyprstack.packages.${pkgs.stdenv.hostPlatform.system}.hyprstack ];
    # Роутинг 1:1 с дефолтным hyprland-portals.conf из пакета hyprstack.
    # HM генерирует файл сам, mkDefault-симлинк модуля hyprstack уступает.
    config.hyprland = {
      default = [ "hyprland" "gtk" ];
      "org.freedesktop.impl.portal.Settings" = [ "hyprstack" "gtk" ];
      "org.freedesktop.impl.portal.FileChooser" = [ "hyprstack" "gtk" ];
      "org.freedesktop.impl.portal.Access" = [ "hyprstack" "gtk" ];
      "org.freedesktop.impl.portal.AppChooser" = [ "hyprstack" "gtk" ];
      "org.freedesktop.impl.portal.Wallpaper" = [ "hyprstack" "gtk" ];
    };
  };

  home.packages = with pkgs; [
    kitty
  ];
}
