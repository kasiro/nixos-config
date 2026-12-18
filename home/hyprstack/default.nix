{
  pkgs,
  inputs,
  lib,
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


  # HM-портал генерирует этот файл из config.hyprland через .text,
  # source из text = mkDefault; модуль hyprstack кладёт .source тоже
  # с mkDefault → ничья приоритетов. Форсим файл пакета (содержимое 1:1).
  xdg.configFile."xdg-desktop-portal/hyprland-portals.conf".source = lib.mkForce "${inputs.hyprstack.packages.${pkgs.stdenv.hostPlatform.system}.hyprstack}/share/hyprstack/defaults/xdg-desktop-portal/hyprland-portals.conf";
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
