
/* FACEGEOM AI — Arctic Graphite facial analysis */
"use strict";

/* =========================================
   ELEMENTS AND STATE
========================================= */

const video = document.getElementById("video");
const canvas = document.getElementById("output");
const ctx = canvas.getContext("2d");
const $ = id => document.getElementById(id);

const placeholder = $("placeholder");
const statusText = $("status");
const startButton = $("startCamera");
const stopButton = $("stopCamera");
const imageInput = $("imageInput");
const scanButton = $("scanFace");
const rescanButton = $("rescanFace");

let faceMesh = null;
let cameraStream = null;
let cameraRunning = false;
let processing = false;
let currentMode = "idle";
let photoObjectUrl = null;

let scanActive = false;
let scanFrames = [];
let scanStartTime = 0;
let scanAnimation = null;

let latestResult = null;
let latestAppearance = null;
let chatHistory = [];

/* Keep the API key on the backend, never in this file. */
const CHAT_API_URL = "https://facegeom-ai-2-0.onrender.com/api/chat";

/* =========================================
   GENERAL HELPERS
========================================= */

function setStatus(message) {
  if (statusText) statusText.textContent = message;
}

function setMetric(id, value) {
  const element = $(id);
  if (element) element.textContent = value;
}

function average(values) {
  return values.length
    ? values.reduce((a, b) => a + b, 0) / values.length
    : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function angleAt(a, vertex, b) {
  const v1 = {
    x: a.x - vertex.x,
    y: a.y - vertex.y
  };

  const v2 = {
    x: b.x - vertex.x,
    y: b.y - vertex.y
  };

  const denominator =
    Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y);

  if (!denominator) return 0;

  const cosine = clamp(
    (v1.x * v2.x + v1.y * v2.y) / denominator,
    -1,
    1
  );

  return Math.acos(cosine) * 180 / Math.PI;
}

function resetMetrics() {
  [
    "faceWidth",
    "faceHeight",
    "eyeDistance",
    "faceRatio",
    "jawAngle",
    "landmarks",
    "symmetryScore",
    "harmonyScore",
    "thirdsValue",
    "eyeSpacingValue",
    "jawProportionValue",
    "midlineValue"
  ].forEach(id => setMetric(id, "--"));

  setMetric("symmetryDescription", "Waiting for facial analysis.");
  setMetric("harmonyDescription", "Waiting for facial analysis.");
}

/* =========================================
   FACIAL GEOMETRY
========================================= */

function calculateAnalysis(points) {
  if (!points || points.length < 455) return null;

  const leftFace = points[234];
  const rightFace = points[454];
  const forehead = points[10];
  const chin = points[152];

  const leftEyeOuter = points[33];
  const rightEyeOuter = points[263];
  const leftEyeInner = points[133];
  const rightEyeInner = points[362];

  const leftJaw = points[172];
  const rightJaw = points[397];

  const noseTip = points[1];
  const brow = points[9];
  const noseBase = points[2];

  const eyeDistance = distance(leftEyeOuter, rightEyeOuter);

  if (eyeDistance < 0.001) return null;

  const faceWidth = distance(leftFace, rightFace) / eyeDistance;
  const faceHeight = distance(forehead, chin) / eyeDistance;
  const faceRatio = faceWidth / faceHeight;

  const jawWidth = distance(leftJaw, rightJaw);
  const cheekWidth = distance(leftFace, rightFace);

  const jawProportion = cheekWidth > 0
    ? jawWidth / cheekWidth
    : 0;

  const eyeSpacing =
    distance(leftEyeInner, rightEyeInner) / eyeDistance;

  const thirds = [
    Math.abs(brow.y - forehead.y),
    Math.abs(noseBase.y - brow.y),
    Math.abs(chin.y - noseBase.y)
  ];

  const thirdsMean = average(thirds);

  const thirdsDeviation = thirdsMean > 0
    ? average(thirds.map(value => Math.abs(value - thirdsMean))) / thirdsMean
    : 0;

  const mirrorPairs = [
    [33, 263],
    [133, 362],
    [159, 386],
    [145, 374],
    [70, 300],
    [105, 334],
    [127, 356],
    [234, 454],
    [172, 397],
    [136, 365],
    [150, 379],
    [176, 400]
  ];

  const midlineX = noseTip.x;

  const pairErrors = mirrorPairs.map(([a, b]) => {
    const pointA = points[a];
    const pointB = points[b];

    const xError = Math.abs(
      (midlineX - pointA.x) - (pointB.x - midlineX)
    );

    return Math.hypot(xError, Math.abs(pointA.y - pointB.y));
  });

  const meanSymmetryError = average(pairErrors);

  const symmetryScore = clamp(
    100 - meanSymmetryError * 350,
    0,
    100
  );

  const thirdsPenalty = clamp(thirdsDeviation * 180, 0, 45);
  const eyePenalty = clamp(Math.abs(eyeSpacing - 1) * 35, 0, 25);
  const jawPenalty = clamp(Math.abs(jawProportion - 0.85) * 35, 0, 25);

  const harmonyScore = clamp(
    100 - thirdsPenalty - eyePenalty - jawPenalty,
    0,
    100
  );

  const jawAngle = angleAt(leftJaw, chin, rightJaw);

  const frontalness =
    Math.abs(leftEyeOuter.y - rightEyeOuter.y) / eyeDistance;

  const thirdRatio = thirds
    .map(value => (value / Math.max(thirdsMean, 0.0001)).toFixed(2))
    .join(" : ");

  setMetric("faceWidth", faceWidth.toFixed(3));
  setMetric("faceHeight", faceHeight.toFixed(3));
  setMetric("eyeDistance", "1.000");
  setMetric("faceRatio", faceRatio.toFixed(3));
  setMetric("jawAngle", jawAngle.toFixed(1) + "°");
  setMetric("landmarks", String(points.length));

  setMetric("thirdsValue", thirdRatio);
  setMetric("eyeSpacingValue", eyeSpacing.toFixed(3));
  setMetric("jawProportionValue", jawProportion.toFixed(3));
  setMetric("midlineValue", (meanSymmetryError / eyeDistance).toFixed(3));

  if (frontalness > 0.18) {
    setMetric("symmetryScore", "--");
    setMetric("harmonyScore", "--");

    setMetric(
      "symmetryDescription",
      "Face alignment is outside the preferred range."
    );

    setMetric(
      "harmonyDescription",
      "Turn your face directly toward the camera."
    );
  } else {
    setMetric("symmetryScore", symmetryScore.toFixed(0));
    setMetric("harmonyScore", harmonyScore.toFixed(0));

    setMetric(
      "symmetryDescription",
      "Estimated from mirrored landmark pairs."
    );

    setMetric(
      "harmonyDescription",
      "Experimental geometric proportion estimate."
    );
  }

  return {
    faceWidth,
    faceHeight,
    faceRatio,
    eyeDistance,
    jawWidth,
    jawProportion,
    eyeSpacing,
    thirdsDeviation,
    thirdRatio,
    symmetryScore,
    harmonyScore,
    meanSymmetryError,
    jawAngle,
    frontalness
  };
}

/* =========================================
   CANVAS AND FACE MESH
========================================= */

function resizeCanvas(width, height) {
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
}

function drawResults(results) {
  const source = currentMode === "photo" ? results.image : video;

  if (!source) return;

  const width =
    source.videoWidth ||
    source.naturalWidth ||
    source.width;

  const height =
    source.videoHeight ||
    source.naturalHeight ||
    source.height;

  if (!width || !height) return;

  resizeCanvas(width, height);
  ctx.clearRect(0, 0, width, height);

  if (currentMode === "camera") {
    ctx.save();
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(source, 0, 0, width, height);
    ctx.restore();
  } else {
    ctx.drawImage(source, 0, 0, width, height);
  }

  if (results.multiFaceLandmarks && results.multiFaceLandmarks.length) {
    const points = results.multiFaceLandmarks[0];
    const analysis = calculateAnalysis(points);

    if (
      scanActive &&
      currentMode === "camera" &&
      analysis &&
      analysis.frontalness <= 0.18
    ) {
      scanFrames.push({
        points: points.map(point => ({
          x: point.x,
          y: point.y,
          z: point.z || 0
        }))
      });
    }

    if (
      typeof drawConnectors === "function" &&
      typeof FACEMESH_TESSELATION !== "undefined"
    ) {
      ctx.save();

      if (currentMode === "camera") {
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
      }

      drawConnectors(
        ctx,
        points,
        FACEMESH_TESSELATION,
        {
          color: "rgba(169, 223, 255, 0.28)",
          lineWidth: 0.6
        }
      );

      if (typeof FACEMESH_CONTOURS !== "undefined") {
        drawConnectors(
          ctx,
          points,
          FACEMESH_CONTOURS,
          {
            color: "#A9DFFF",
            lineWidth: 1.2
          }
        );
      }

      ctx.restore();
    }

    if (placeholder) placeholder.style.display = "none";

    setStatus(scanActive ? "SCAN IN PROGRESS" : "FACE DETECTED");

    if (
      currentMode === "photo" &&
      analysis &&
      analysis.frontalness <= 0.18
    ) {
      latestResult = analysis;
      latestAppearance = analyzeAppearance(source, points);

      showFinalReport(analysis, 1, latestAppearance);

      setMetric(
        "reportStatus",
        "Photo analysis completed from one image."
      );

      openReport();
    }

  } else {
    resetMetrics();

    setStatus(scanActive ? "SEARCHING FOR FACE..." : "NO FACE DETECTED");

    if (placeholder) placeholder.style.display = "flex";
  }
}

/* =========================================
   MEDIAPIPE INITIALIZATION
========================================= */

async function initializeFaceMesh() {
  if (faceMesh) return faceMesh;

  if (typeof FaceMesh === "undefined") {
    throw new Error(
      "MediaPipe did not load. Check your internet connection and reload."
    );
  }

  faceMesh = new FaceMesh({
    locateFile: file =>
      "https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/" + file
  });

  faceMesh.setOptions({
    maxNumFaces: 1,
    refineLandmarks: true,
    minDetectionConfidence: 0.5,
    minTrackingConfidence: 0.5
  });

  faceMesh.onResults(results => {
    drawResults(results);
    processing = false;
  });

  return faceMesh;
}

/* =========================================
   CAMERA CONTROLS
========================================= */

async function startCamera() {
  try {
    if (cameraRunning) return;

    setStatus("STARTING CAMERA...");

    await initializeFaceMesh();

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera access requires HTTPS or localhost.");
    }

    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user" },
      audio: false
    });

    video.srcObject = cameraStream;
    await video.play();

    currentMode = "camera";
    cameraRunning = true;
    processing = false;

    scanButton.disabled = false;

    if (placeholder) placeholder.style.display = "none";

    setStatus("CAMERA ACTIVE");

    setScanFeedback(
      "Camera ready. Position your face in the frame.",
      0
    );

    async function cameraLoop() {
      if (!cameraRunning) return;

      if (!processing && video.readyState >= 2) {
        processing = true;

        try {
          await faceMesh.send({ image: video });
        } catch (error) {
          processing = false;
          console.error(error);
          setStatus("ANALYSIS ERROR");
        }
      }

      requestAnimationFrame(cameraLoop);
    }

    requestAnimationFrame(cameraLoop);

  } catch (error) {
    console.error(error);

    setStatus("CAMERA ERROR");

    alert(error.message || "Could not start the camera.");

    stopCamera();
  }
}

function stopCamera() {
  cancelScan();

  cameraRunning = false;
  processing = false;

  if (cameraStream) {
    cameraStream.getTracks().forEach(track => track.stop());
    cameraStream = null;
  }

  if (video) {
    video.pause();
    video.srcObject = null;
  }

  scanButton.disabled = true;

  if (currentMode === "camera") {
    currentMode = "idle";

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    resizeCanvas(1, 1);

    resetMetrics();

    if (placeholder) placeholder.style.display = "flex";

    setStatus("SYSTEM READY");

    setScanFeedback(
      "Start the camera to begin.",
      0
    );
  }
}

/* =========================================
   PHOTO ANALYSIS
========================================= */

async function analyzePhoto(file) {
  if (!file || !file.type.startsWith("image/")) {
    alert("Please choose a valid image file.");
    return;
  }

  try {
    stopCamera();

    await initializeFaceMesh();

    if (photoObjectUrl) {
      URL.revokeObjectURL(photoObjectUrl);
    }

    photoObjectUrl = URL.createObjectURL(file);

    const image = new Image();

    image.onload = async () => {
      currentMode = "photo";
      processing = true;

      if (placeholder) placeholder.style.display = "none";

      setStatus("ANALYZING PHOTO...");

      try {
        await faceMesh.send({ image });

        processing = false;
        setStatus("PHOTO ANALYSIS COMPLETE");

      } catch (error) {
        processing = false;

        console.error(error);

        setStatus("PHOTO ANALYSIS ERROR");

        alert("Could not analyze this photo. Try another image.");
      }
    };

    image.onerror = () => {
      setStatus("IMAGE ERROR");
      alert("The selected image could not be opened.");
    };

    image.src = photoObjectUrl;

  } catch (error) {
    console.error(error);

    setStatus("SYSTEM ERROR");

    alert(
      error.message ||
      "Could not initialize facial analysis."
    );
  }
}

/* =========================================
   SCAN PROGRESS
========================================= */

function setScanFeedback(message, percent) {
  setMetric("scanCountdown", message);
  setMetric("scanPercent", Math.round(percent) + "%");

  const bar = $("scanProgress");

  if (bar) {
    bar.style.width = percent + "%";
  }
}

function startFinalScan() {
  if (!cameraRunning || currentMode !== "camera") {
    alert("Please start the camera before scanning.");
    return;
  }

  cancelScan();

  scanFrames = [];
  scanActive = true;
  scanStartTime = Date.now();

  $("finalReport").classList.remove("visible");
  $("finalReport").setAttribute("aria-hidden", "true");

  document.body.style.overflow = "";

  scanButton.disabled = true;
  scanButton.textContent = "SCANNING...";

  setStatus("SCAN IN PROGRESS");

  function updateScan() {
    if (!scanActive) return;

    const elapsed = (Date.now() - scanStartTime) / 1000;
    const remaining = Math.max(0, 5 - elapsed);

    setScanFeedback(
      "Scanning face... " + remaining.toFixed(1) + " seconds remaining",
      Math.min(100, elapsed / 5 * 100)
    );

    if (elapsed >= 5) {
      finishFinalScan();
    } else {
      scanAnimation = requestAnimationFrame(updateScan);
    }
  }

  updateScan();
}

function cancelScan() {
  scanActive = false;

  if (scanAnimation !== null) {
    cancelAnimationFrame(scanAnimation);
    scanAnimation = null;
  }

  if (scanButton) {
    scanButton.disabled = !cameraRunning;
    scanButton.textContent = "START 5-SECOND SCAN";
  }
}

function averageLandmarks(frames) {
  if (!frames.length) return null;

  const count = frames[0].points.length;
  const output = [];

  for (let i = 0; i < count; i++) {
    output.push({
      x: average(frames.map(frame => frame.points[i].x)),
      y: average(frames.map(frame => frame.points[i].y)),
      z: average(frames.map(frame => frame.points[i].z))
    });
  }

  return output;
}

/* =========================================
   APPEARANCE AND COLOUR ESTIMATION
========================================= */

function analyzeAppearance(source, points) {
  try {
    const width =
      source.videoWidth ||
      source.naturalWidth ||
      source.width;

    const height =
      source.videoHeight ||
      source.naturalHeight ||
      source.height;

    if (!width || !height || !points || points.length < 353) {
      return null;
    }

    const sampleCanvas = document.createElement("canvas");
    const sampleCtx = sampleCanvas.getContext(
      "2d",
      { willReadFrequently: true }
    );

    sampleCanvas.width = width;
    sampleCanvas.height = height;

    sampleCtx.drawImage(source, 0, 0, width, height);

    /* Small cheek patches reduce hair, eye and background contamination.
       This is still a rough image estimate, not a colourimeter. */

    const cheekPoints = [
      points[123],
      points[352],
      points[50],
      points[280]
    ];

    const patchRadius = Math.max(3, Math.round(width * 0.008));

    const rgb = [];
    const luminance = [];
    const localDifferences = [];

    for (const point of cheekPoints) {
      const centerX = Math.round(point.x * width);
      const centerY = Math.round(point.y * height);

      const x = Math.max(0, centerX - patchRadius);
      const y = Math.max(0, centerY - patchRadius);

      const w = Math.min(width - x, patchRadius * 2 + 1);
      const h = Math.min(height - y, patchRadius * 2 + 1);

      if (w < 2 || h < 2) continue;

      const data = sampleCtx.getImageData(x, y, w, h).data;

      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const index = (py * w + px) * 4;

          const red = data[index];
          const green = data[index + 1];
          const blue = data[index + 2];

          const light =
            0.2126 * red +
            0.7152 * green +
            0.0722 * blue;

          if (light > 28 && light < 242) {
            rgb.push([red, green, blue]);
            luminance.push(light);
          }
        }
      }

      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w - 1; px++) {
          const indexA = (py * w + px) * 4;
          const indexB = (py * w + px + 1) * 4;

          const lightA =
            0.2126 * data[indexA] +
            0.7152 * data[indexA + 1] +
            0.0722 * data[indexA + 2];

          const lightB =
            0.2126 * data[indexB] +
            0.7152 * data[indexB + 1] +
            0.0722 * data[indexB + 2];

          localDifferences.push(Math.abs(lightA - lightB));
        }
      }
    }

    if (rgb.length < 40) return null;

    const mean = channel =>
      rgb.reduce((sum, pixel) => sum + pixel[channel], 0) / rgb.length;

    const red = mean(0);
    const green = mean(1);
    const blue = mean(2);

    const brightness = average(luminance);
    const redBlue = red - blue;

    let tone = "Mid-range image tone";

    if (brightness < 105) {
      tone = "Deeper image tone";
    } else if (brightness > 178) {
      tone = "Lighter image tone";
    }

    let undertone = "Neutral-leaning estimate";

    if (redBlue > 13) {
      undertone = "Warm-leaning estimate";
    } else if (redBlue < -10) {
      undertone = "Cool-leaning estimate";
    }

    const textureVariation = average(localDifferences);

    let texture = "Moderate image variation";

    if (textureVariation < 5.5) {
      texture = "Lower image variation";
    } else if (textureVariation > 12) {
      texture = "Higher image variation";
    }

    let palette = "Navy, forest green, stone, burgundy and soft cream";

    let paletteColors = [
      { name: "Navy", hex: "#243B53" },
      { name: "Forest green", hex: "#355E3B" },
      { name: "Stone", hex: "#A8A29E" },
      { name: "Burgundy", hex: "#722F37" },
      { name: "Soft cream", hex: "#F2EBDD" }
    ];

    if (undertone.startsWith("Warm")) {
      palette = "Olive, warm navy, terracotta, chocolate and cream";

      paletteColors = [
        { name: "Olive", hex: "#667447" },
        { name: "Warm navy", hex: "#293F59" },
        { name: "Terracotta", hex: "#B65E42" },
        { name: "Chocolate", hex: "#4A3028" },
        { name: "Cream", hex: "#E9DCC8" }
      ];
    }

    if (undertone.startsWith("Cool")) {
      palette = "Charcoal, cool navy, berry, slate and crisp white";

      paletteColors = [
        { name: "Charcoal", hex: "#343A40" },
        { name: "Cool navy", hex: "#263A59" },
        { name: "Berry", hex: "#7B365A" },
        { name: "Slate", hex: "#718096" },
        { name: "Crisp white", hex: "#F3F5F7" }
      ];
    }

    return {
      tone,
      undertone,
      texture,
      palette,
      paletteColors,
      note:
        "Experimental estimates from small cheek-image samples. " +
        "Lighting, white balance, makeup and camera quality can change the result. " +
        "Texture variation is pixel variation only — not a skin-condition or pore assessment."
    };

  } catch (error) {
    console.warn("Appearance estimate unavailable:", error);
    return null;
  }
}

function renderPaletteSwatches(colors) {
  const container = $("paletteSwatches");

  if (!container) return;

  container.replaceChildren();

  if (!Array.isArray(colors) || !colors.length) return;

  colors.forEach(color => {
    const swatch = document.createElement("span");

    swatch.className = "palette-swatch";
    swatch.style.backgroundColor = color.hex;
    swatch.title = color.name;
    swatch.setAttribute("aria-label", color.name);

    container.appendChild(swatch);
  });
}

/* =========================================
   FINISH SCAN
========================================= */

function finishFinalScan() {
  scanActive = false;

  if (scanAnimation !== null) {
    cancelAnimationFrame(scanAnimation);
    scanAnimation = null;
  }

  scanButton.disabled = false;
  scanButton.textContent = "START 5-SECOND SCAN";

  const count = scanFrames.length;

  if (count < 10) {
    setStatus("SCAN INCOMPLETE");

    setScanFeedback(
      "Not enough stable face frames. Face the camera directly and try again.",
      100
    );

    setMetric(
      "reportStatus",
      "Scan incomplete — not enough stable frames were collected."
    );

    openReport();

    $("reportTitle").textContent = "Scan incomplete";
    $("faceShapeSummary").textContent =
      "Please face the camera directly and try again.";

    $("finalFaceShape").textContent = "Not available";

    return;
  }

  const points = averageLandmarks(scanFrames);
  const result = calculateAnalysis(points);

  if (!result || result.frontalness > 0.18) {
    setStatus("SCAN INCOMPLETE");

    setScanFeedback(
      "Face alignment was not stable. Please scan again.",
      100
    );

    setMetric(
      "reportStatus",
      "Scan incomplete — face alignment was not stable."
    );

    openReport();

    $("reportTitle").textContent = "Scan incomplete";
    $("faceShapeSummary").textContent =
      "Keep your head straight and try another scan.";

    $("finalFaceShape").textContent = "Not available";

    return;
  }

  latestResult = result;
  latestAppearance = analyzeAppearance(video, points);

  showFinalReport(result, count, latestAppearance);

  setStatus("ANALYSIS COMPLETE");

  setScanFeedback(
    "Scan complete. " + count + " stable frames analysed.",
    100
  );

  setMetric(
    "reportStatus",
    "Analysis completed using " + count + " stable frames."
  );

  openReport();
}

/* =========================================
   FACE SHAPE ESTIMATION
========================================= */

function estimateFaceShape(result) {
  if (result.faceRatio >= 0.88) return "Round / Broad";
  if (result.faceRatio <= 0.68) return "Oblong / Long";
  if (result.jawProportion >= 0.88) return "Square-like";
  if (result.jawProportion <= 0.70) return "Heart / Tapered";

  return "Oval-like";
}

function getStyleProfile(shape) {
  const profiles = {
    "Round / Broad": {
      description:
        "Your measured width-to-height ratio falls in the broader range of this project's face-shape heuristic.",
      hair: "Height and texture on top; cleaner, tighter sides",
      hairWhy:
        "A textured quiff, side-part or moderate pompadour can add vertical structure. Avoid excessive width at the temples if you want a more elongated outline.",
      grooming: "Short boxed beard or neat stubble",
      groomingWhy:
        "A slightly defined beard line can add visual structure. If clean-shaven, keep the cheek and neck areas tidy.",
      glasses: "Rectangular or softly angular frames",
      glassesWhy:
        "Angular frame shapes create contrast with a rounder outline. Frame width should still fit your actual face comfortably.",
      colours: "Start with navy, charcoal, forest green and off-white",
      coloursWhy:
        "These are versatile wardrobe colours, not colours inferred from the camera. Test shades in natural daylight against your skin."
    },

    "Oblong / Long": {
      description:
        "Your measured width-to-height ratio falls in the longer range of this project's face-shape heuristic.",
      hair: "Moderate side volume with a low-to-medium profile",
      hairWhy:
        "A textured crop, classic side-part or fringe can keep the silhouette balanced. Avoid adding excessive height if you prefer a shorter-looking outline.",
      grooming: "Even stubble or a short, fuller beard",
      groomingWhy:
        "Keep beard length balanced rather than creating a long pointed chin. A clean shave can also work.",
      glasses: "Wayfarer, round or medium-depth frames",
      glassesWhy:
        "Frames with a little more vertical depth can visually balance a longer outline. Prioritize fit over trend.",
      colours: "Try deep blue, olive, burgundy, stone and cream",
      coloursWhy:
        "These are adaptable colour options, not a skin-tone diagnosis. Compare them in natural light."
    },

    "Square-like": {
      description:
        "Your estimated jaw-to-cheek proportion falls in the broader-jaw range of this project's heuristic.",
      hair: "Textured crop, loose side-part or soft fringe",
      hairWhy:
        "Texture and a slightly softer outline can complement a defined jaw. You can keep the sides neat without making the cut overly severe.",
      grooming: "Short stubble or a neatly shaped short beard",
      groomingWhy:
        "Keep the beard edges intentional and avoid an overly heavy squared-off outline if you want a softer finish.",
      glasses: "Round, oval or softly curved frames",
      glassesWhy:
        "Curved frames can contrast with angular facial lines. Check bridge and temple fit.",
      colours: "Try charcoal, muted blue, cream, dark green and earth tones",
      coloursWhy:
        "These are flexible wardrobe choices, not colours detected by the scan."
    },

    "Heart / Tapered": {
      description:
        "Your estimated jaw-to-cheek proportion falls in the narrower-jaw range of this project's heuristic.",
      hair: "Layered texture with controlled height and some side movement",
      hairWhy:
        "A textured fringe, medium-length layers or relaxed side-part can help balance the upper and lower outline. Avoid extreme height if you want less emphasis on the forehead.",
      grooming: "Light stubble or a short beard with balanced chin length",
      groomingWhy:
        "A little lower-face definition can be an option. Keep the shape natural rather than making the chin appear excessively pointed.",
      glasses: "Thin oval, round or subtle aviator-style frames",
      glassesWhy:
        "Softer frames can work well with a tapered lower outline. Choose a frame width that sits naturally.",
      colours: "Try slate, navy, warm neutrals, olive and burgundy",
      coloursWhy:
        "These are general palette ideas. Camera lighting cannot accurately identify your undertone."
    },

    "Oval-like": {
      description:
        "Your measured proportions fall within the middle range of this project's face-shape heuristic.",
      hair: "Versatile options: textured crop, side-part, quiff or medium layers",
      hairWhy:
        "This estimate suggests flexibility. Choose based on hair texture, hairline, maintenance and the look you actually want.",
      grooming: "Clean shave, light stubble or a short shaped beard",
      groomingWhy:
        "Several grooming approaches may work. Keep proportions neat and choose the maintenance level you can sustain.",
      glasses: "Most classic frame shapes; start with rectangular or softly rounded",
      glassesWhy:
        "The estimated outline is relatively balanced, so fit and personal style matter more than strict face-shape rules.",
      colours: "Build around navy, charcoal, cream, olive and muted earth tones",
      coloursWhy:
        "These are reliable starting points, not a colour analysis. Test clothing in daylight."
    }
  };

  return profiles[shape] || profiles["Oval-like"];
}

/* =========================================
   FINAL REPORT
========================================= */

function showFinalReport(result, frameCount, appearance = null) {
  const shape = estimateFaceShape(result);
  const style = getStyleProfile(shape);

  setMetric("reportTitle", "Your face profile");
  setMetric("faceShapeSummary", style.description);
  setMetric("finalFaceShape", shape);
  setMetric("shapeDescription", style.description);

  setMetric("finalRatio", result.faceRatio.toFixed(3));

  setMetric("finalSymmetry", result.symmetryScore.toFixed(0) + " / 100");
  setMetric("finalHarmony", result.harmonyScore.toFixed(0) + " / 100");

  setMetric("finalWidth", result.faceWidth.toFixed(3));
  setMetric("finalHeight", result.faceHeight.toFixed(3));
  setMetric("finalEyeSpacing", result.eyeSpacing.toFixed(3));
  setMetric("finalJaw", result.jawProportion.toFixed(3));

  setMetric("hairRecommendation", style.hair);
  setMetric("hairReason", style.hairWhy);

  setMetric("groomingRecommendation", style.grooming);
  setMetric("groomingReason", style.groomingWhy);

  setMetric("glassesRecommendation", style.glasses);
  setMetric("glassesReason", style.glassesWhy);

  setMetric("colourRecommendation", style.colours);
  setMetric("colourReason", style.coloursWhy);

  const appearanceData = appearance || null;

  setMetric(
    "skinToneEstimate",
    appearanceData?.tone || "Not available"
  );

  setMetric(
    "skinUndertoneEstimate",
    appearanceData?.undertone || "Not available"
  );

  setMetric(
    "skinTextureEstimate",
    appearanceData?.texture || "Not available"
  );

  setMetric(
    "colourPaletteEstimate",
    appearanceData?.palette || "Use the general colour direction above"
  );

  setMetric(
    "appearanceNote",
    appearanceData?.note ||
      "Appearance estimates could not be calculated for this scan. Try even, natural lighting and keep the camera steady."
  );

  renderPaletteSwatches(appearanceData?.paletteColors || []);

  let observation =
    "The scan averaged " + frameCount + " stable frames. ";

  observation += result.thirdsDeviation < 0.12
    ? "The measured facial thirds were relatively similar in length. "
    : "The measured facial thirds showed some variation. ";

  observation += result.symmetryScore >= 85
    ? "Detected mirrored landmark pairs showed relatively low positional differences. "
    : "Detected mirrored landmark pairs showed measurable positional differences. ";

  observation +=
    "These are observations about 2D image geometry, not facial quality.";

  setMetric("finalObservation", observation);

  chatHistory = [];

  if ($("chatMessages")) {
    $("chatMessages").innerHTML =
      '<div class="chat-message assistant-message">' +
      '<strong>FACEGEOM AI</strong>' +
      "<p>Your scan suggests an " + shape +
      " profile. Ask me about the recommendations or any measurement in this report.</p>" +
      "</div>";
  }
}

/* =========================================
   REPORT OPEN / CLOSE
========================================= */

function openReport() {
  const overlay = $("finalReport");

  overlay.classList.add("visible");
  overlay.setAttribute("aria-hidden", "false");

  document.body.style.overflow = "hidden";
}

function closeFinalReport() {
  const overlay = $("finalReport");

  overlay.classList.remove("visible");
  overlay.setAttribute("aria-hidden", "true");

  document.body.style.overflow = "";
}

/* =========================================
   EVENT LISTENERS
========================================= */

startButton?.addEventListener("click", startCamera);
stopButton?.addEventListener("click", stopCamera);
scanButton?.addEventListener("click", startFinalScan);

rescanButton?.addEventListener("click", () => {
  closeFinalReport();

  if (currentMode === "photo") {
    setScanFeedback(
      "Start the camera to perform another 5-second scan.",
      0
    );

    return;
  }

  if (!cameraRunning) {
    startCamera();
    return;
  }

  startFinalScan();
});

imageInput?.addEventListener("change", event => {
  const file = event.target.files?.[0];

  if (file) {
    analyzePhoto(file);
  }

  event.target.value = "";
});

$("closeReport")?.addEventListener("click", closeFinalReport);

$("finalReport")?.addEventListener("click", event => {
  if (event.target === $("finalReport")) {
    closeFinalReport();
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeFinalReport();
  }
});

document.querySelectorAll(".report-tab").forEach(button => {
  button.addEventListener("click", () => {
    const tab = button.dataset.tab;

    document.querySelectorAll(".report-tab").forEach(item => {
      item.classList.toggle("active", item === button);
    });

    $("overviewTab").classList.toggle("active", tab === "overview");
    $("assistantTab").classList.toggle("active", tab === "assistant");
  });
});

/* =========================================
   CHAT MARKDOWN
========================================= */

function escapeChatHtml(value) {
  return value.replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function inlineChatMarkdown(value) {
  return escapeChatHtml(value)
    .replace(/\\([#*_`|])/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function renderChatMarkdown(element, markdown) {
  const lines = String(markdown || "")
    .replace(/\r/g, "")
    .split("\n");

  const html = [];

  let inList = false;
  let listType = "";

  const closeList = () => {
    if (inList) {
      html.push(listType === "ol" ? "</ol>" : "</ul>");
      inList = false;
      listType = "";
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const trimmed = line.trim().replace(/\\([#*_`|])/g, "$1");

    if (!trimmed) {
      closeList();
      continue;
    }

    if (
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      closeList();

      const cells = text =>
        text.trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map(cell => cell.trim());

      const headers = cells(line);

      html.push(
        "<table><thead><tr>" +
        headers.map(cell =>
          "<th>" + inlineChatMarkdown(cell) + "</th>"
        ).join("") +
        "</tr></thead><tbody>"
      );

      i += 2;

      while (i < lines.length && lines[i].includes("|")) {
        const row = cells(lines[i]);

        html.push(
          "<tr>" +
          headers.map((_, index) =>
            "<td>" + inlineChatMarkdown(row[index] || "") + "</td>"
          ).join("") +
          "</tr>"
        );

        i++;
      }

      html.push("</tbody></table>");
      i--;

      continue;
    }

    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);

    if (heading) {
      closeList();

      const level = heading[1].length;

      html.push(
        `<h${level + 2}>${inlineChatMarkdown(heading[2])}</h${level + 2}>`
      );

      continue;
    }

    if (/^([-*_])\1\1+$/.test(trimmed)) {
      closeList();
      html.push("<hr>");
      continue;
    }

    const bullet = trimmed.match(/^[-*]\s+(.+)$/);
    const numbered = trimmed.match(/^\d+[.)]\s+(.+)$/);

    if (bullet || numbered) {
      const nextType = numbered ? "ol" : "ul";

      if (!inList || listType !== nextType) {
        closeList();

        html.push(nextType === "ol" ? "<ol>" : "<ul>");

        inList = true;
        listType = nextType;
      }

      html.push(
        "<li>" +
        inlineChatMarkdown((bullet || numbered)[1]) +
        "</li>"
      );

      continue;
    }

    closeList();

    html.push(
      "<p>" + inlineChatMarkdown(trimmed) + "</p>"
    );
  }

  closeList();

  element.innerHTML = html.join("");
  element.classList.add("markdown-content");
}

function addChatMessage(message, sender) {
  const box = document.createElement("div");

  box.className = sender === "user"
    ? "chat-message user-message"
    : "chat-message assistant-message";

  const heading = document.createElement("strong");

  heading.textContent = sender === "user"
    ? "YOU"
    : "FACEGEOM AI";

  const paragraph = document.createElement("div");

  if (sender === "assistant") {
    renderChatMarkdown(paragraph, message);
  } else {
    paragraph.textContent = message;
  }

  box.append(heading, paragraph);

  $("chatMessages").appendChild(box);
  $("chatMessages").scrollTop = $("chatMessages").scrollHeight;

  return paragraph;
}

/* =========================================
   CHAT CONTEXT
========================================= */

function getChatScanContext() {
  return {
    faceShape: $("finalFaceShape").textContent,
    symmetry: $("finalSymmetry").textContent,
    harmony: $("finalHarmony").textContent,
    faceRatio: $("finalRatio").textContent,
    faceWidth: $("finalWidth").textContent,
    faceHeight: $("finalHeight").textContent,
    eyeSpacing: $("finalEyeSpacing").textContent,
    jawProportion: $("finalJaw").textContent,

    hairstyle: $("hairRecommendation").textContent,
    grooming: $("groomingRecommendation").textContent,
    glasses: $("glassesRecommendation").textContent,

    clothingColours: $("colourRecommendation").textContent,

    skinTone: $("skinToneEstimate").textContent,
    skinUndertone: $("skinUndertoneEstimate").textContent,
    skinTextureVariation: $("skinTextureEstimate").textContent,
    colourPalette: $("colourPaletteEstimate").textContent,

    observations: $("finalObservation").textContent
  };
}

/* =========================================
   CHAT REQUEST
========================================= */

async function sendChatMessage(message) {
  if (!message.trim()) return;

  addChatMessage(message, "user");

  chatHistory.push({
    role: "user",
    content: message
  });

  $("chatInput").value = "";
  $("chatInput").disabled = true;
  $("chatSend").disabled = true;

  setMetric("chatStatus", "Preparing response...");

  if (!CHAT_API_URL) {
    addChatMessage(
      "The chat interface is ready, but the AI service is not connected yet. The API key must stay securely on the backend.",
      "assistant"
    );

    chatHistory.pop();

    $("chatInput").disabled = false;
    $("chatSend").disabled = false;

    setMetric("chatStatus", "AI service not connected.");

    return;
  }

  let streamedReply = "";
  let responseParagraph = null;

  try {
    const response = await fetch(CHAT_API_URL, {
      method: "POST",

      headers: {
        "Content-Type": "application/json"
      },

      body: JSON.stringify({
        message,
        context: getChatScanContext(),
        history: chatHistory.slice(-10)
      })
    });

    if (!response.ok) {
      let errorMessage = "AI service returned " + response.status;

      try {
        const errorData = await response.json();

        if (errorData?.error) {
          errorMessage = errorData.error;
        }
      } catch {}

      throw new Error(errorMessage);
    }

    responseParagraph = addChatMessage("", "assistant");

    setMetric("chatStatus", "FACEGEOM AI is typing...");

    const contentType =
      response.headers.get("content-type") || "";

    /* JSON response */

    if (contentType.includes("application/json")) {
      const data = await response.json();

      streamedReply =
        typeof data.reply === "string"
          ? data.reply
          : typeof data.message === "string"
            ? data.message
            : "";

      if (!streamedReply) {
        throw new Error("The AI service returned an empty response.");
      }

      for (
        let index = 0;
        index < streamedReply.length;
        index += 4
      ) {
        responseParagraph.textContent =
          streamedReply.slice(0, index + 4);

        const chatBox = $("chatMessages");

        chatBox.scrollTop = chatBox.scrollHeight;

        await new Promise(resolve => setTimeout(resolve, 12));
      }

    } else {
      /* Plain-text streaming response */

      if (!response.body) {
        throw new Error(
          "Your browser does not support response streaming."
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { value, done } = await reader.read();

        if (done) break;

        const chunk = decoder.decode(value, { stream: true });

        if (chunk) {
          streamedReply += chunk;

          responseParagraph.textContent = streamedReply;

          const chatBox = $("chatMessages");

          chatBox.scrollTop = chatBox.scrollHeight;
        }
      }

      streamedReply += decoder.decode();
    }

    streamedReply = streamedReply.trim();

    if (!streamedReply) {
      responseParagraph.parentElement?.remove();

      throw new Error("The AI service returned an empty response.");
    }

    renderChatMarkdown(responseParagraph, streamedReply);

    chatHistory.push({
      role: "assistant",
      content: streamedReply
    });

    setMetric("chatStatus", "AI assistant connected.");

  } catch (error) {
    console.error("Chatbot error:", error);

    if (responseParagraph && !streamedReply.trim()) {
      responseParagraph.parentElement?.remove();
    }

    if (streamedReply.trim()) {
      chatHistory.push({
        role: "assistant",
        content: streamedReply.trim()
      });

      addChatMessage(
        "The connection was interrupted. The response above may be incomplete.",
        "assistant"
      );

    } else {
      addChatMessage(
        error.message === "Failed to fetch"
          ? "I couldn't connect to the AI service. Please try again later."
          : "I couldn't complete that response: " + error.message,
        "assistant"
      );
    }

    setMetric("chatStatus", "Connection error.");

  } finally {
    $("chatInput").disabled = false;
    $("chatSend").disabled = false;
    $("chatInput").focus();
  }
}

/* =========================================
   CHAT EVENT LISTENERS
========================================= */

$("chatForm")?.addEventListener("submit", event => {
  event.preventDefault();

  const message = $("chatInput").value.trim();

  if (message) {
    sendChatMessage(message);
  }
});

document.querySelectorAll(".chat-prompt").forEach(button => {
  button.addEventListener("click", () => {
    sendChatMessage(button.textContent.trim());
  });
});

/* =========================================
   CLEANUP AND INITIALIZATION
========================================= */

window.addEventListener("beforeunload", () => {
  stopCamera();

  if (photoObjectUrl) {
    URL.revokeObjectURL(photoObjectUrl);
  }
});

resetMetrics();
setStatus("SYSTEM READY");
setScanFeedback("Start the camera to begin.", 0);
