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
  };

  home.packages = with pkgs; [
    kitty
  ];
}
