import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { FaceMesh } from '@mediapipe/face_mesh';
import { Camera } from '@mediapipe/camera_utils';

// グローバル変数
let scene, camera, renderer;
let vrmModel = null;
let faceMesh = null;
let cameraInstance = null;
let headBone = null;
let bodyMask = null;

// UI要素
const vrmInput = document.getElementById('vrmInput');
const startCameraButton = document.getElementById('startCamera');
const statusDiv = document.getElementById('status');
const videoElement = document.getElementById('video');
const canvasElement = document.getElementById('output');

// Three.jsのセットアップ
function initThreeJS() {
    // シーン
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x212121);

    // カメラ
    camera = new THREE.PerspectiveCamera(
        45,
        window.innerWidth / window.innerHeight,
        0.1,
        100
    );
    camera.position.set(0, 1.4, 1.5);
    camera.lookAt(0, 1.4, 0);

    // レンダラー
    renderer = new THREE.WebGLRenderer({
        canvas: canvasElement,
        antialias: true,
        alpha: true
    });
    renderer.setSize(window.innerWidth, window.innerHeight - 100);
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.shadowMap.enabled = true;

    // ライト
    const directionalLight = new THREE.DirectionalLight(0xffffff, 1);
    directionalLight.position.set(1, 1, 1);
    scene.add(directionalLight);

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambientLight);

    // リサイズ処理
    window.addEventListener('resize', onWindowResize);
}

function onWindowResize() {
    const height = window.innerHeight - 100;
    camera.aspect = window.innerWidth / height;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, height);
}

// VRMモデルのロード
vrmInput.addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    statusDiv.textContent = 'VRMモデルを読み込み中...';

    const blob = file;
    const url = URL.createObjectURL(blob);

    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));

    try {
        const gltf = await loader.loadAsync(url);

        // 既存のVRMモデルを削除
        if (vrmModel) {
            scene.remove(vrmModel.scene);
            VRMUtils.deepDispose(vrmModel.scene);
        }

        vrmModel = gltf.userData.vrm;

        // VRMモデルをシーンに追加
        scene.add(vrmModel.scene);

        // 頭のボーンを取得
        headBone = vrmModel.humanoid.getNormalizedBoneNode('head');

        // 体のマスクを作成（オクルージョンカリング用）
        createBodyMask();

        statusDiv.textContent = 'VRMモデルを読み込みました。カメラを起動してください。';
        startCameraButton.disabled = false;

        // VRMの初期位置を調整
        vrmModel.scene.position.set(0, 0, 0);

    } catch (error) {
        console.error('VRM load error:', error);
        statusDiv.textContent = 'VRMモデルの読み込みに失敗しました: ' + error.message;
    }

    URL.revokeObjectURL(url);
});

// 体のマスク作成（オクルージョンカリング用）
function createBodyMask() {
    if (!vrmModel) return;

    // レンダリング順序を設定して、正しい深度関係を保つ
    vrmModel.scene.traverse((object) => {
        if (object.isMesh) {
            // ボーンの親を確認して、頭の子孫かどうかを判定
            let isHeadPart = false;
            let current = object;

            // 頭の子孫かチェック
            while (current.parent) {
                if (current === headBone) {
                    isHeadPart = true;
                    break;
                }
                current = current.parent;
            }

            // レンダリング順序を設定
            // 体の部分は先にレンダリング（renderOrder = 0）
            // 頭の部分は後にレンダリング（renderOrder = 1）
            // これにより、深度テストで正しい遮蔽関係が保たれる
            if (isHeadPart) {
                object.renderOrder = 1;
            } else {
                object.renderOrder = 0;
            }

            // 深度テストと深度書き込みを有効化
            if (object.material) {
                const materials = Array.isArray(object.material)
                    ? object.material
                    : [object.material];

                materials.forEach(material => {
                    material.depthWrite = true;
                    material.depthTest = true;
                });
            }
        }
    });
}

// MediaPipe Face Meshのセットアップ
function initFaceMesh() {
    faceMesh = new FaceMesh({
        locateFile: (file) => {
            return `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`;
        }
    });

    faceMesh.setOptions({
        maxNumFaces: 1,
        refineLandmarks: true,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5
    });

    faceMesh.onResults(onFaceMeshResults);
}

// 顔検出結果の処理
function onFaceMeshResults(results) {
    if (!results.multiFaceLandmarks || results.multiFaceLandmarks.length === 0) {
        return;
    }

    const landmarks = results.multiFaceLandmarks[0];

    if (vrmModel && headBone) {
        updateHeadPosition(landmarks);
    }
}

// 頭の位置を更新
function updateHeadPosition(landmarks) {
    // 顔の中心点を計算（鼻の頂点を使用）
    const noseTip = landmarks[1]; // 鼻の先端
    const foreheadCenter = landmarks[10]; // 額の中心

    // 顔の向きを計算
    const leftEye = landmarks[33];
    const rightEye = landmarks[263];
    const chin = landmarks[152];

    // 位置の調整（カメラ座標をワールド座標に変換）
    const x = (noseTip.x - 0.5) * 2;
    const y = -(noseTip.y - 0.5) * 2;
    const z = -noseTip.z * 2;

    // 頭の位置を更新
    if (headBone) {
        headBone.position.set(x, y + 1.4, z);

        // 顔の回転を計算
        const eyeCenter = {
            x: (leftEye.x + rightEye.x) / 2,
            y: (leftEye.y + rightEye.y) / 2
        };

        // ヨー（左右の回転）
        const yaw = Math.atan2(rightEye.x - leftEye.x, 0.1) * 0.5;

        // ピッチ（上下の回転）
        const pitch = (noseTip.y - eyeCenter.y) * 2;

        // ロール（傾き）
        const roll = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);

        // 回転を適用
        headBone.rotation.set(pitch, yaw, roll);
    }
}

// カメラの起動
startCameraButton.addEventListener('click', async () => {
    if (!vrmModel) {
        statusDiv.textContent = 'まずVRMモデルを読み込んでください。';
        return;
    }

    try {
        statusDiv.textContent = 'カメラを起動中...';

        // MediaPipe Face Meshの初期化
        initFaceMesh();

        // カメラの起動
        cameraInstance = new Camera(videoElement, {
            onFrame: async () => {
                await faceMesh.send({ image: videoElement });
            },
            width: 640,
            height: 480
        });

        await cameraInstance.start();

        statusDiv.textContent = 'カメラ起動完了。顔トラッキング中...';
        startCameraButton.disabled = true;

        // アニメーションループの開始
        animate();

    } catch (error) {
        console.error('Camera error:', error);
        statusDiv.textContent = 'カメラの起動に失敗しました: ' + error.message;
    }
});

// アニメーションループ
function animate() {
    requestAnimationFrame(animate);

    if (vrmModel) {
        // VRMモデルの更新
        const deltaTime = 0.016; // 約60fps
        vrmModel.update(deltaTime);
    }

    renderer.render(scene, camera);
}

// 初期化
initThreeJS();
animate();
