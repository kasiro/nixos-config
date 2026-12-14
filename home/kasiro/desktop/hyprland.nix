# Hyprland configuration for home-manager
# Based on swrneko/dots-next
#
# Единственный источник конфига — ./hyprland/hyprland.lua (Lua API Hyprland 0.57).

{ pkgs, lib, inputs, ... }:
let
  hyprscroller-vertical = pkgs.hyprlandPlugins.mkHyprlandPlugin (finalAttrs: {
    pluginName = "hyprscroller";
    version = "0-unstable-2025-04-15";
    src = pkgs.fetchFromGitHub {
      owner = "berz20";
      repo = "hyprscroller-vertical";
      rev = "master"; # или конкретный коммит
      hash = "sha256-rNEo9MyuMmV/y/mnUZethYHQSVddWuXEXRiXyC/6E9Y="; # получите через nix-prefetch-github
    };
    nativeBuildInputs = [ pkgs.cmake ];
    meta = {
      homepage = "https://github.com/berz20/hyprscroller-vertical";
      description = "Hyprland scrolling layout plugin with vertical alignment";
      license = pkgs.lib.licenses.mit;
      platforms = pkgs.lib.platforms.linux;
    };
  });
in {
  wayland.windowManager.hyprland = {
    enable = true;

    # Сам Hyprland ставит NixOS-модуль programs.hyprland (flake input hyprland),
    # пакет из nixpkgs здесь не нужен.
    package = null;

    # xdg-desktop-portal-hyprland регистрирует NixOS-модуль programs.hyprland —
    # повторное подключение даёт коллизию user-юнитов «File exists».
    portalPackage = null;

    configType = "lua";
    systemd.enable = true;
    xwayland.enable = true;

    # В этой ревизии home-manager нет опций extraLuaFiles/sourceFile/configFile,
    # поэтому содержимое репозиториевского Lua вставляется в генерируемый
    # ~/.config/hypr/hyprland.lua через extraConfig.
    extraConfig = lib.fileContents ./hyprland/hyprland.lua;

    # Плагины Hyprland
    plugins = [
      hyprscroller-vertical
    ];
  };

  programs.noctalia = {
    enable = true;
    package = pkgs.noctalia;
    settings = ./hyprland/settings.toml;
  };

  # Шрифты
  fonts.fontconfig.enable = true;
  home.packages = with pkgs; [
    xrdb
    xrandr
    xsetroot
    xprop
    xwininfo
    xdg-utils
  ];

  # XDG порталы (только gtk: hyprland-портал уже даёт NixOS-модуль)
  xdg.portal = {
    enable = lib.mkForce true;
    extraPortals = with pkgs; [
      xdg-desktop-portal-gtk
    ];
    configPackages = with pkgs; [
      noctalia
    ];
  };

  # Конфигурационные файлы
  xdg.configFile = {
    # Hyprlock конфиг
    "hypr/hyprlock.conf".source = ./hyprland/hyprlock.conf;
  };
}
