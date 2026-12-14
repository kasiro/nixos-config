# Точка входа — только оглавление. Вся логика в модулях.
{ inputs, ... }: {
  imports = [
    ./modules
    ./users
  ];

  system.stateVersion = "26.05";
}
