/* Cosmic Exploration Design: 3D Globe with space aesthetic
 * - Deep space background with starfield
 * - Realistic Earth with texture mapping
 * - Smooth rotation with mouse/touch controls
 */

import { useEffect, useLayoutEffect, useRef } from "react";
import * as THREE from "three";

interface Globe3DProps {
  onGlobeReady?: (globe: THREE.Mesh) => void;
  rotation?: { x: number; y: number; z: number };
  onCrosshairIntersect?: (lat: number, lon: number) => void;
  isConnected?: boolean;
}

export default function Globe3D({
  onGlobeReady,
  rotation,
  onCrosshairIntersect,
  isConnected,
}: Globe3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const globeRef = useRef<THREE.Mesh | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const previousMouseRef = useRef({ x: 0, y: 0 });
  const rotationVelocityRef = useRef({ x: 0, y: 0 });
  const raycasterRef = useRef<THREE.Raycaster>(new THREE.Raycaster());
  const controlsRef = useRef({ rotation, isConnected, onCrosshairIntersect });

  useLayoutEffect(() => {
    controlsRef.current = { rotation, isConnected, onCrosshairIntersect };
  }, [rotation, isConnected, onCrosshairIntersect]);

  useEffect(() => {
    if (!containerRef.current) return;

    // Scene setup
    const scene = new THREE.Scene();
    sceneRef.current = scene;

    // Camera setup
    const camera = new THREE.PerspectiveCamera(
      45,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    camera.position.z = 5;
    cameraRef.current = camera;

    // Renderer setup
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    containerRef.current.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Starfield background
    const starGeometry = new THREE.BufferGeometry();
    const starCount = 3000;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);

    for (let i = 0; i < starCount * 3; i += 3) {
      // Random position in sphere
      const radius = 50 + Math.random() * 50;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 2 - 1);

      starPositions[i] = radius * Math.sin(phi) * Math.cos(theta);
      starPositions[i + 1] = radius * Math.sin(phi) * Math.sin(theta);
      starPositions[i + 2] = radius * Math.cos(phi);

      // Star colors (blue-white to yellow-white)
      const colorChoice = Math.random();
      if (colorChoice < 0.7) {
        // Blue-white stars
        starColors[i] = 0.8 + Math.random() * 0.2;
        starColors[i + 1] = 0.9 + Math.random() * 0.1;
        starColors[i + 2] = 1.0;
      } else {
        // Yellow-white stars
        starColors[i] = 1.0;
        starColors[i + 1] = 0.9 + Math.random() * 0.1;
        starColors[i + 2] = 0.7 + Math.random() * 0.2;
      }
    }

    starGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(starPositions, 3)
    );
    starGeometry.setAttribute(
      "color",
      new THREE.BufferAttribute(starColors, 3)
    );

    const starMaterial = new THREE.PointsMaterial({
      size: 0.1,
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      sizeAttenuation: true,
    });

    const stars = new THREE.Points(starGeometry, starMaterial);
    scene.add(stars);

    // Globe geometry
    const globeGeometry = new THREE.SphereGeometry(2, 64, 64);

    // Texture loader
    const textureLoader = new THREE.TextureLoader();

    // Load Earth texture
    textureLoader.load(
      "https://private-us-east-1.manuscdn.com/sessionFile/FR0k0SOyCj3KjskEUDIP6S/sandbox/WV31GOilfbCUuuuJoeLwgv-img-1_1770071151000_na1fn_ZWFydGgtdGV4dHVyZQ.png?x-oss-process=image/resize,w_1920,h_1920/format,webp/quality,q_80&Expires=1798761600&Policy=eyJTdGF0ZW1lbnQiOlt7IlJlc291cmNlIjoiaHR0cHM6Ly9wcml2YXRlLXVzLWVhc3QtMS5tYW51c2Nkbi5jb20vc2Vzc2lvbkZpbGUvRlIwazBTT3lDajNLanNrRVVESVA2Uy9zYW5kYm94L1dWMzFHT2lsZmJDVXV1dUpvZUx3Z3YtaW1nLTFfMTc3MDA3MTE1MTAwMF9uYTFmbl9aV0Z5ZEdndGRHVjRkSFZ5WlEucG5nP3gtb3NzLXByb2Nlc3M9aW1hZ2UvcmVzaXplLHdfMTkyMCxoXzE5MjAvZm9ybWF0LHdlYnAvcXVhbGl0eSxxXzgwIiwiQ29uZGl0aW9uIjp7IkRhdGVMZXNzVGhhbiI6eyJBV1M6RXBvY2hUaW1lIjoxNzk4NzYxNjAwfX19XX0_&Key-Pair-Id=K2HSFNDJXOU9YS&Signature=ZVfA5QEoAmmwYVsQMuZE~HMyKAXlvOx1CU-L7PkdvgHU4OaLlgCiStzS-BAeTMjmGDA6-hzt-1IktexvsXpyAoEezMWBgP7ADx62dJ8nEY~PRPBN8wwWy3BP29rLA7GgC8Qt~FBFNleQVxy43KtjOQn3ZN6-SxKwcw50NxTzsrHeHJvXnAOA12-FPYG2adfmGkeEwmDb7I4mYpEFyquMtsuJqHctdYb5Qidme59PUjQKrfWjnFwUyJBugE1LCkg7NE~gF5kpqFy-M6~1UpFMjHZ5~cr77cLWXzwc5NSQai9rLU~ywWing4akwEyWGcBYsuZlq~aJAzA2MNgq7OwFig__",
      texture => {
        const globeMaterial = new THREE.MeshPhongMaterial({
          map: texture,
          shininess: 15,
          specular: new THREE.Color(0x333333),
        });

        const globe = new THREE.Mesh(globeGeometry, globeMaterial);
        globeRef.current = globe;
        scene.add(globe);

        // Notify parent component
        if (onGlobeReady) {
          onGlobeReady(globe);
        }
      },
      undefined,
      error => {
        console.error("Error loading Earth texture:", error);
        // Fallback to basic material
        const globeMaterial = new THREE.MeshPhongMaterial({
          color: 0x2233ff,
          shininess: 15,
        });
        const globe = new THREE.Mesh(globeGeometry, globeMaterial);
        globeRef.current = globe;
        scene.add(globe);

        if (onGlobeReady) {
          onGlobeReady(globe);
        }
      }
    );

    // Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
    scene.add(ambientLight);

    const directionalLight = new THREE.DirectionalLight(0xffffff, 1.0);
    directionalLight.position.set(5, 3, 5);
    scene.add(directionalLight);

    // Animation loop
    const animate = () => {
      animationFrameRef.current = requestAnimationFrame(animate);
      const { rotation, isConnected, onCrosshairIntersect } =
        controlsRef.current;

      // Rotate stars slowly
      stars.rotation.y += 0.0001;

      // Apply rotation from props if provided (BLE controller)
      if (rotation && globeRef.current) {
        rotationVelocityRef.current = { x: 0, y: 0 };
        globeRef.current.rotation.set(rotation.x, rotation.y, rotation.z);
      } else if (globeRef.current && !isDraggingRef.current) {
        // Apply velocity damping when not dragging
        rotationVelocityRef.current.x *= 0.95;
        rotationVelocityRef.current.y *= 0.95;

        globeRef.current.rotation.x += rotationVelocityRef.current.x;
        globeRef.current.rotation.y += rotationVelocityRef.current.y;

        // Auto-rotation only when controller is not connected
        if (
          !isConnected &&
          Math.abs(rotationVelocityRef.current.x) < 0.001 &&
          Math.abs(rotationVelocityRef.current.y) < 0.001
        ) {
          globeRef.current.rotation.y += 0.001;
        }
      }

      // Raycasting from center of screen to globe
      if (globeRef.current && cameraRef.current && onCrosshairIntersect) {
        // Center of screen in normalized device coordinates
        const mouse = new THREE.Vector2(0, 0);

        globeRef.current.updateWorldMatrix(true, false);
        cameraRef.current.updateWorldMatrix(true, false);
        raycasterRef.current.setFromCamera(mouse, cameraRef.current);
        const intersects = raycasterRef.current.intersectObject(
          globeRef.current
        );

        if (intersects.length > 0) {
          const point = intersects[0].point;

          // Get current globe rotation for debugging
          const globeRotation = globeRef.current.rotation;

          // Convert 3D point to lat/lon
          // We need to account for the globe's rotation
          // Transform the point to globe's local space
          const localPoint = point.clone();
          const inverseMatrix = new THREE.Matrix4();
          inverseMatrix.copy(globeRef.current.matrixWorld).invert();
          localPoint.applyMatrix4(inverseMatrix);

          // Normalize the point
          const normalizedPoint = localPoint.normalize();

          // Calculate latitude (angle from equator)
          const lat = Math.asin(normalizedPoint.y) * (180 / Math.PI);

          // Calculate longitude (angle around Y axis)
          // atan2(x, z) gives angle from Z axis, texture is rotated -90°
          let lon =
            Math.atan2(normalizedPoint.x, normalizedPoint.z) * (180 / Math.PI);
          // Subtract 90° to match the texture mapping
          lon = lon - 90;
          // Normalize to -180 to 180 range
          if (lon < -180) lon += 360;

          onCrosshairIntersect(lat, lon);
        } else {
        }
      }

      renderer.render(scene, camera);
    };

    animate();

    // Handle window resize
    const handleResize = () => {
      if (!cameraRef.current || !rendererRef.current) return;

      cameraRef.current.aspect = window.innerWidth / window.innerHeight;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(window.innerWidth, window.innerHeight);
    };

    window.addEventListener("resize", handleResize);

    // Mouse/Touch controls
    const handlePointerDown = (e: PointerEvent) => {
      isDraggingRef.current = true;
      previousMouseRef.current = { x: e.clientX, y: e.clientY };
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (
        !isDraggingRef.current ||
        !globeRef.current ||
        controlsRef.current.rotation
      )
        return;

      const deltaX = e.clientX - previousMouseRef.current.x;
      const deltaY = e.clientY - previousMouseRef.current.y;

      rotationVelocityRef.current.y = deltaX * 0.005;
      rotationVelocityRef.current.x = deltaY * 0.005;

      globeRef.current.rotation.y += rotationVelocityRef.current.y;
      globeRef.current.rotation.x += rotationVelocityRef.current.x;

      previousMouseRef.current = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = () => {
      isDraggingRef.current = false;
    };

    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);
    renderer.domElement.addEventListener("pointerleave", handlePointerUp);

    // Cleanup
    return () => {
      window.removeEventListener("resize", handleResize);

      if (rendererRef.current) {
        rendererRef.current.domElement.removeEventListener(
          "pointerdown",
          handlePointerDown
        );
        rendererRef.current.domElement.removeEventListener(
          "pointermove",
          handlePointerMove
        );
        rendererRef.current.domElement.removeEventListener(
          "pointerup",
          handlePointerUp
        );
        rendererRef.current.domElement.removeEventListener(
          "pointerleave",
          handlePointerUp
        );
      }

      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }

      if (rendererRef.current && containerRef.current) {
        containerRef.current.removeChild(rendererRef.current.domElement);
        rendererRef.current.dispose();
      }

      // Dispose geometries and materials
      globeGeometry.dispose();
      starGeometry.dispose();
      starMaterial.dispose();
    };
  }, [onGlobeReady]);

  // Update rotation when prop changes
  useEffect(() => {
    if (rotation && globeRef.current) {
      globeRef.current.rotation.x = rotation.x;
      globeRef.current.rotation.y = rotation.y;
      globeRef.current.rotation.z = rotation.z;
    }
  }, [rotation]);

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 w-full h-full"
      style={{ touchAction: "none" }}
    />
  );
}
