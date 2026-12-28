// ChemFlow Studio - Three.js Visualization
// Flowsheet viewer with 3D pipes, nodes, and device stencils.
// Driven by the same data model that feeds test suites.
// Supports real-time collaborative editing via WebSocket.

// ------------------------------------------------------------
// Scene setup
// ------------------------------------------------------------

/**
 * Initialize a Three.js scene for ChemFlow flowsheet visualization.
 * @param {Object} options - { container: HTMLElement, width, height, autoResize }
 * @returns {Object} Three.js scene, camera, renderer, and control helpers
 */
function initThreeScene({ container, width = 800, height = 600, autoResize = true } = {}) {
  // Check if Three.js is available
  if (typeof THREE === 'undefined') {
    console.error('Three.js not loaded. Import three.js before calling initThreeScene.');
    return null;
  }

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(window.devicePixelRatio);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0a0a);

  const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 1000);
  camera.position.set(10, 10, 15);
  camera.lookAt(0, 0, 0);

  // Orbit controls for interaction
  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0, 0);
  controls.update = function() {};

  // Resize handler
  if (autoResize) {
    window.addEventListener('resize', () => {
      const w = container ? container.clientWidth : window.innerWidth;
      const h = container ? container.clientHeight : window.innerHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
  }

  // Add ambient light
  const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
  scene.add(ambientLight);

  // Add directional light
  const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
  dirLight.position.set(5, 10, 7.5);
  scene.add(dirLight);

  // Return scene graph
  return {
    scene,
    renderer,
    camera,
    controls,
    resize: (w, h) => {
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  };
}

// ------------------------------------------------------------
// Stream pipe geometry
// ------------------------------------------------------------

/**
 * Create a Three.js pipe mesh between two points.
 * Represents a process stream connection.
 * @param {number} fromX - start X [m] or normalized coord
 * @param {number} fromY - start Y
 * @param {number} fromZ - start Z
 * @param {number} toX - end X
 * @param {number} toY - end Y
 * @param {number} toZ - end Z
 * @param {number} radius - pipe radius (m)
 * @param {number} radialSegments - pipe tubular segments
 * @param {THREE.Color} color - pipe color
 * @returns {THREE.Mesh} pipe mesh
 */
function createPipeMesh(fromX, fromY, fromZ, toX, toY, toZ, radius = 0.2, radialSegments = 8, color = new THREE.Color(0x1e90ff)) {
  const points = [
    new THREE.Vector3(fromX, fromY, fromZ),
    new THREE.Vector3(toX, toY, toZ)
  ];

  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.MeshPhongMaterial({
    color: color.getHex(),
    transparent: true,
    opacity: 0.8,
    shading: THREE.SmoothShading
  });

  const pipe = new THREE.Mesh(geometry, material);

  // Add cylinder geometry for better appearance if radius > 0
  if (radius > 0) {
    const tubeGeometry = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(points),
      64, // segments along tube
      radius, // radius
      radialSegments, // radial segments
      false // closed tube
    );
    const tubeMesh = new THREE.Mesh(tubeGeometry, material);
    // Replace the basic geometry with the tube geometry
    pipe.geometry.dispose();
    pipe.geometry = tubeGeometry;
  }

  return pipe;
}

// ------------------------------------------------------------
// Node symbols (units, columns, vessels)
// ------------------------------------------------------------

/**
 * Create a node symbol for a ChemFlow unit operation.
 * @param {string} type - unit type: 'column', 'heater', 'cooler', 'pump', 'mixer', 'valve', 'tank'
 * @param {THREE.Vector3} position - world position
 * @param {THREE.Color} color - node color
 * @param {string} label - display label
 * @returns {THREE.Group} node group with mesh + label
 */
function createNodeSymbol(type, position, color = new THREE.Color(0x555555), label = '') {
  const group = new THREE.Group();
  group.position.copy(position);

  let mesh;

  switch (type) {
    case 'column':
      // Distillation column: tall cylinder
      const colGeom = new THREE.CylinderGeometry(0.5, 0.5, 4, 12, 1, true);
      mesh = new THREE.Mesh(colGeom, new THREE.MeshPhongMaterial({ color: color.getHex() }));
      mesh.scale.y = 4; // adjust height
      break;

    case 'tank':
      // Storage tank: cylinder on base
      const tankGeom = new THREE.CylinderGeometry(1, 1, 2, 12, 1, true);
      const tankBase = new THREE.CircleGeometry(1, 12);
      const tankMesh = new THREE.Mesh(tankGeom, new THREE.MeshPhongMaterial({ color: color.getHex() }));
      tankMesh.position.y = -1;
      tankMesh.scale.y = 2;
      group.add(tankMesh);

      const baseMesh = new THREE.Mesh(tankBase, new THREE.MeshPhongMaterial({ color: color.getHex(), side: THREE.DoubleSide }));
      baseMesh.position.y = -1.01;
      group.add(baseMesh);
      mesh = group; // use group as mesh
      break;

    case 'pump':
      // Pump: simplified with impeller
      const pumpGeom = new THREE.CylinderGeometry(0.3, 0.3, 1, 8, 1, true);
      mesh = new THREE.Mesh(pumpGeom, new THREE.MeshPhongMaterial({ color: color.getHex() }));
      break;

    case 'heater':
      // Heater: block with indicator light
      const heaterGeom = new THREE.BoxGeometry(1, 0.5, 0.5);
      mesh = new THREE.Mesh(heaterGeom, new THREE.MeshPhongMaterial({ color: color.getHex() }));
      // Add light
      const light = new THREE.PointLight(color.getHex(), 0.3, 2);
      light.position.set(0, 0.3, 0);
      group.add(light);
      break;

    case 'valve':
      // Valve: simple cone
      const valveGeom = new THREE.ConeGeometry(0.3, 0.6, 8);
      mesh = new THREE.Mesh(valveGeom, new THREE.MeshPhongMaterial({ color: color.getHex() }));
      mesh.rotation.x = Math.PI / 2;
      break;

    case 'mixer':
      // Mixer: impeller on shaft
      const mixerGeom = new THREE.CylinderGeometry(0.3, 0.3, 1, 12, 1, true);
      mesh = new THREE.Mesh(mixerGeom, new THREE.MeshPhongMaterial({ color: color.getHex() }));
      // Add blades
      const bladeGeom = new THREE.BoxGeometry(0.1, 0.5, 0.1);
      for (let i = 0; i < 6; i++) {
        const blade = new THREE.Mesh(bladeGeom, new THREE.MeshPhongMaterial({ color: color.getHex() }));
        blade.rotation.z = (i / 6) * Math.PI;
        blade.position.set(Math.cos((i / 6) * Math.PI) * 0.35, 0, Math.sin((i / 6) * Math.PI) * 0.35);
        group.add(blade);
      }
      group.add(mesh);
      mesh = group;
      break;

    default:
      // Generic node: box
      const boxGeom = new THREE.BoxGeometry(0.5, 0.5, 0.5);
      mesh = new THREE.Mesh(boxGeom, new THREE.MeshPhongMaterial({ color: color.getHex() }));
      break;
  }

  if (mesh) group.add(mesh);

  // Label sprite (simple text)
  if (label) {
    const labelMaterial = new THREE.SpriteMaterial({ map: createLabelSprite(label) });
    const sprite = new THREE.Sprite(labelMaterial);
    sprite.position.set(0, 1.2, 0);
    sprite.scale.set(1, 0.5, 0.5);
    group.add(sprite);
  }

  return group;
}

// Helper: create a simple text texture for labels
function createLabelSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  context.fillStyle = 'rgba(255, 255, 255, 1)';
  context.fillStyle = '#000';
  context.font = 'bold 36px Arial';
  context.textBaseline = 'middle';
  context.fillStyle = '#ffffff';
  context.fillText(text, 128, 32);
  context.strokeText(text, 128, 32);
  return new THREE.Texture(canvas);
}

// ------------------------------------------------------------
// Collaborative state (WebSocket-based)
// ------------------------------------------------------------

/**
 * WebSocket-based collaborative state manager.
 * Broadcasts scene graph changes to all connected peers.
 * @param {string} url - WebSocket server URL
 * @param {Object} initialState - initial scene description
 * @returns {Object} { send, onMessage, disconnect }
 */
function initCollaboration(url, initialState = {}) {
  const socket = new WebSocket(url);

  let localState = initialState;

  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    switch (msg.type) {
      case 'update':
        localState = { ...localState, ...msg.data };
        break;
      case 'sync':
        localState = msg.data;
        break;
    }
  };

  const send = (update) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(update));
    }
  };

  const onMessage = (callback) => {
    // Callback already set via socket.onmessage
    // This is for external registration
    return callback;
  };

  const disconnect = () => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.close();
    }
  };

  return { send, onMessage, disconnect };
}

// ------------------------------------------------------------
// Render loop
// ------------------------------------------------------------

/**
 * Main animation loop for the Three.js visualization.
 * @param {Object} viz - visualization object from initThreeScene
 * @param {Function} update - function(scene, delta) to update scene state
 * @param {Function} onEachFrame - function called each frame
 */
function renderLoop(viz, update, onEachFrame) {
  let lastTime = Date.now();

  function animate() {
    const now = Date.now();
    const delta = (now - lastTime) / 1000; // seconds
    lastTime = now;

    // Update scene state
    if (update) update(viz.scene, delta);

    // Render
    viz.renderer.render(viz.scene, viz.camera);

    // Call per-frame hook
    if (onEachFrame) onEachFrame(viz, delta);

    // Orbit controls update
    if (viz.controls) viz.controls.update();

    requestAnimationFrame(animate);
  }

  animate();
}

// ------------------------------------------------------------
// Export all functions
// ============================================================

export {
  initThreeScene,
  createPipeMesh,
  createNodeSymbol,
  initCollaboration,
  renderLoop,
  createLabelSprite
};