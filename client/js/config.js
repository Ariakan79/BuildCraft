// Global namespace + shared constants. Loaded first.
window.MC = {};

MC.CFG = {
  CHUNK: 16,            // chunk width/depth in blocks
  HEIGHT: 96,           // world height in blocks
  RENDER_DIST: 10,      // chunks meshed in each direction around the player
  WATER_LEVEL: 22,

  GRAVITY: 24,
  JUMP_SPEED: 8.2,
  WALK_SPEED: 4.4,
  SPRINT_SPEED: 6.8,
  FLY_SPEED: 11,
  SWIM_UP: 4.5,

  PLAYER_HALF_W: 0.3,   // half width of the player AABB
  PLAYER_HEIGHT: 1.8,
  EYE_HEIGHT: 1.62,

  REACH: 6,             // block interaction distance
  BREAK_REPEAT_MS: 220, // hold-to-break/place repeat interval

  DAY_LENGTH: 600,      // seconds per full day/night cycle

  MOVE_SEND_MS: 100,    // how often we report our position
  MESH_BUILDS_PER_FRAME: 3,
};
