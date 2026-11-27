/* FACEGEOM AI — facial landmark analysis and clean results board */
"use strict";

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
let chatHistory = [];

/* Add a secure backend URL here only after deploying the backend.
   Never place an API key in this public JavaScript file. */
const CHAT_API_URL = "https://facegeom-ai-2-0.onrender.com/api/chat";

function setStatus(message) { if (statusText) statusText.textContent = message; }
function setMetric(id, value) { const el = $(id); if (el) el.textContent = value; }
function average(values) { return values.length ? values.reduce((a,b)=>a+b,0)/values.length : 0; }
function clamp(value,min,max) { return Math.max(min,Math.min(max,value)); }
function distance(a,b) { return Math.hypot(a.x-b.x,a.y-b.y); }

function angleAt(a, vertex, b) {
  const v1={x:a.x-vertex.x,y:a.y-vertex.y}, v2={x:b.x-vertex.x,y:b.y-vertex.y};
  const den=Math.hypot(v1.x,v1.y)*Math.hypot(v2.x,v2.y);
  if(!den) return 0;
  const cos=clamp((v1.x*v2.x+v1.y*v2.y)/den,-1,1);
  return Math.acos(cos)*180/Math.PI;
}

function resetMetrics() {
  ["faceWidth","faceHeight","eyeDistance","faceRatio","jawAngle","landmarks","symmetryScore","harmonyScore","thirdsValue","eyeSpacingValue","jawProportionValue","midlineValue"].forEach(id=>setMetric(id,"--"));
  setMetric("symmetryDescription","Waiting for facial analysis.");
  setMetric("harmonyDescription","Waiting for facial analysis.");
}

function calculateAnalysis(points) {
  if(!points || points.length<455) return null;

  const leftFace=points[234], rightFace=points[454], forehead=points[10], chin=points[152];
  const leftEyeOuter=points[33], rightEyeOuter=points[263], leftEyeInner=points[133], rightEyeInner=points[362];
  const leftJaw=points[172], rightJaw=points[397], noseTip=points[1], brow=points[9], noseBase=points[2];

  const eyeDistance=distance(leftEyeOuter,rightEyeOuter);
  if(eyeDistance<.001) return null;

  const faceWidth=distance(leftFace,rightFace)/eyeDistance;
  const faceHeight=distance(forehead,chin)/eyeDistance;
  const faceRatio=faceWidth/faceHeight;
  const jawWidth=distance(leftJaw,rightJaw);
  const cheekWidth=distance(leftFace,rightFace);
  const jawProportion=cheekWidth>0?jawWidth/cheekWidth:0;
  const eyeSpacing=distance(leftEyeInner,rightEyeInner)/eyeDistance;

  const thirds=[Math.abs(brow.y-forehead.y),Math.abs(noseBase.y-brow.y),Math.abs(chin.y-noseBase.y)];
  const thirdsMean=average(thirds);
  const thirdsDeviation=thirdsMean>0?average(thirds.map(v=>Math.abs(v-thirdsMean)))/thirdsMean:0;

  const mirrorPairs=[[33,263],[133,362],[159,386],[145,374],[70,300],[105,334],[127,356],[234,454],[172,397],[136,365],[150,379],[176,400]];
  const midlineX=noseTip.x;
  const pairErrors=mirrorPairs.map(([a,b])=>{
    const A=points[a],B=points[b];
    const xError=Math.abs((midlineX-A.x)-(B.x-midlineX));
    return Math.hypot(xError,Math.abs(A.y-B.y));
  });

  const meanSymmetryError=average(pairErrors);
  const symmetryScore=clamp(100-meanSymmetryError*350,0,100);
  const thirdsPenalty=clamp(thirdsDeviation*180,0,45);
  const eyePenalty=clamp(Math.abs(eyeSpacing-1)*35,0,25);
  const jawPenalty=clamp(Math.abs(jawProportion-.85)*35,0,25);
  const harmonyScore=clamp(100-thirdsPenalty-eyePenalty-jawPenalty,0,100);
  const jawAngle=angleAt(leftJaw,chin,rightJaw);
  const frontalness=Math.abs(leftEyeOuter.y-rightEyeOuter.y)/eyeDistance;
  const thirdRatio=thirds.map(v=>(v/Math.max(thirdsMean,.0001)).toFixed(2)).join(" : ");

  setMetric("faceWidth",faceWidth.toFixed(3));
  setMetric("faceHeight",faceHeight.toFixed(3));
  setMetric("eyeDistance","1.000");
  setMetric("faceRatio",faceRatio.toFixed(3));
  setMetric("jawAngle",jawAngle.toFixed(1)+"°");
  setMetric("landmarks",String(points.length));
  setMetric("thirdsValue",thirdRatio);
  setMetric("eyeSpacingValue",eyeSpacing.toFixed(3));
  setMetric("jawProportionValue",jawProportion.toFixed(3));
  setMetric("midlineValue",(meanSymmetryError/eyeDistance).toFixed(3));

  if(frontalness>.18) {
    setMetric("symmetryScore","--");
    setMetric("harmonyScore","--");
    setMetric("symmetryDescription","Face alignment is outside the preferred range.");
    setMetric("harmonyDescription","Turn your face directly toward the camera.");
  } else {
    setMetric("symmetryScore",symmetryScore.toFixed(0));
    setMetric("harmonyScore",harmonyScore.toFixed(0));
    setMetric("symmetryDescription","Estimated from mirrored landmark pairs.");
    setMetric("harmonyDescription","Experimental geometric proportion estimate.");
  }

  return {
    faceWidth,faceHeight,faceRatio,eyeDistance,jawWidth,
    jawProportion,eyeSpacing,thirdsDeviation,thirdRatio,
    symmetryScore,harmonyScore,meanSymmetryError,jawAngle,frontalness
  };
}

function resizeCanvas(w,h) {
  canvas.width=Math.max(1,Math.round(w));
  canvas.height=Math.max(1,Math.round(h));
}

function drawResults(results) {
  const source=currentMode==="photo"?results.image:video;
  if(!source) return;

  const width=source.videoWidth||source.naturalWidth||source.width;
  const height=source.videoHeight||source.naturalHeight||source.height;
  if(!width||!height) return;

  resizeCanvas(width,height);
  ctx.clearRect(0,0,width,height);

  if(currentMode==="camera") {
    ctx.save();
    ctx.translate(width,0);
    ctx.scale(-1,1);
    ctx.drawImage(source,0,0,width,height);
    ctx.restore();
  } else {
    ctx.drawImage(source,0,0,width,height);
  }

  if(results.multiFaceLandmarks&&results.multiFaceLandmarks.length) {
    const points=results.multiFaceLandmarks[0];
    const analysis=calculateAnalysis(points);

    if(scanActive&&currentMode==="camera"&&analysis&&analysis.frontalness<=.18) {
      scanFrames.push({
        points:points.map(p=>({x:p.x,y:p.y,z:p.z||0}))
      });
    }

    if(typeof drawConnectors==="function"&&typeof FACEMESH_TESSELATION!=="undefined") {
      ctx.save();

      if(currentMode==="camera") {
        ctx.translate(width,0);
        ctx.scale(-1,1);
      }

      drawConnectors(ctx,points,FACEMESH_TESSELATION,{
        color:"rgba(72,198,239,0.28)",lineWidth:.5
      });

      if(typeof FACEMESH_CONTOURS!=="undefined") {
        drawConnectors(ctx,points,FACEMESH_CONTOURS,{
          color:"#48c6ef",lineWidth:1
        });
      }

      ctx.restore();
    }

    if(placeholder) placeholder.style.display="none";
    setStatus(scanActive?"SCAN IN PROGRESS":"FACE DETECTED");

  } else {
    resetMetrics();
    setStatus(scanActive?"SEARCHING FOR FACE...":"NO FACE DETECTED");
    if(placeholder) placeholder.style.display="flex";
  }
}

async function initializeFaceMesh() {
  if(faceMesh) return faceMesh;

  if(typeof FaceMesh==="undefined") {
    throw new Error("MediaPipe did not load. Check your internet connection and reload.");
  }

  faceMesh=new FaceMesh({
    locateFile:file=>"https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/"+file
  });

  faceMesh.setOptions({
    maxNumFaces:1,
    refineLandmarks:true,
    minDetectionConfidence:.5,
    minTrackingConfidence:.5
  });

  faceMesh.onResults(results=>{
    drawResults(results);
    processing=false;
  });

  return faceMesh;
}

async function startCamera() {
  try {
    if(cameraRunning) return;
