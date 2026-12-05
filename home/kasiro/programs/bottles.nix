{ pkgs, ... }:
{
  home.packages = with pkgs; [ # или environment.systemPackages
    bottles
  ];
}
