import {
    Scene,
    PerspectiveCamera,
    WebGLRenderer,
    Color,
    PCFShadowMap,
    AmbientLight,
    DirectionalLight,
    MeshStandardMaterial,
    Mesh,
    SphereGeometry,
    Vector3,
    Euler,
    TextureLoader,
    SRGBColorSpace,
    RepeatWrapping,
    FloatType,
    EquirectangularReflectionMapping,
} from 'three'

import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

import { DSTLoaderSurfaceProjection } from './DSTLoaderSurfaceProjection.js'
import { GLTFLoader } from 'three/addons/Addons.js'
import { ColourPicker } from './ColourPicker.js'

import { UltraHDRLoader } from 'three/addons/loaders/UltraHDRLoader.js';
import { Slider } from './Slider'

const gltfLoader = new GLTFLoader()

const designPalette = [
    "white",
    "lightgray",
    "darkgray",
    "black",
    "white",
]
const logoPalette = [
    "#3a3a3a",
    "white"
]

const hdrLoader = new UltraHDRLoader();
hdrLoader.setDataType( FloatType );

// Scene
const scene = new Scene()
scene.background = new Color(0x111111)

const textureLoader = new TextureLoader()

const dstLoader = new DSTLoaderSurfaceProjection()

const ThreeScene = () => {

    const hdris = [
        "brown_photostudio_2k.jpg",
        "blue_photo_studio_2k.jpg",
        "bank_vault_2k.jpg",
        "bell_tower_2k.jpg",
        "lighthouse_interior_2k.jpg",
        "glasshouse_interior_2k.jpg",
        "historic_passage_2k.jpg",
    ]

    hdrLoader.load( `./HDRIJPEG/${hdris[5]}`, function ( texture ) {

        texture.mapping = EquirectangularReflectionMapping;
        texture.needsUpdate = true;

        // scene.background = texture;
        scene.environment = texture;
        
        scene.environmentRotation.y = -Math.PI / 2

    } );


    
    const container = document.querySelector('.threeContainer')
    
    if (!container) return
    
    const sizes = {
        width: container.offsetWidth,
        height: container.offsetHeight
    }
    
    // Camera
    const camera = new PerspectiveCamera(
        45,
        sizes.width / sizes.height,
        0.1,
        1000
    )
    camera.position.set(10, 0, 12)
    
    // Renderer
    const renderer = new WebGLRenderer({
        antialias: true,
        alpha: true
    })
    renderer.setSize(sizes.width, sizes.height)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    container.appendChild(renderer.domElement)
    
    // Orbit Controls
    const orbitControls = new OrbitControls(camera, renderer.domElement)
    orbitControls.enableDamping = true
    orbitControls.dampingFactor = 0.05
    
    // Lighting
    // const ambientLight = new AmbientLight(0xffffff, 0.5)
    // // scene.add(ambientLight)
    
    // const directionalLight = new DirectionalLight(0xffffff, 1)
    // directionalLight.position.set(5, 10, 5)
    // directionalLight.castShadow = true
    // // scene.add(directionalLight)

    setupMeshAndDst()

    // Resize Handler
    const handleResize = () => {
        sizes.width = container.offsetWidth
        sizes.height = container.offsetHeight

        camera.aspect = sizes.width / sizes.height
        camera.updateProjectionMatrix()
        renderer.setSize(sizes.width, sizes.height)
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    }

    window.addEventListener('resize', handleResize)

    // Animation Loop
    renderer.setAnimationLoop(() => {
        orbitControls.update()
        renderer.render(scene, camera)
    }) 
}


const setupMeshAndDst = async () => {

    const geometry = new SphereGeometry(3, 64, 64);

    const material = new MeshStandardMaterial({
        color: 0x4488ff,
        roughness: 0.5,
        metalness: 0.1
    });

    const mesh = new Mesh(geometry, material);

    mesh.castShadow = true;
    mesh.receiveShadow = true;

    // scene.add(mesh);

    const cap = await gltfLoader.loadAsync("./Models/cap.glb")

    cap.scene.scale.setScalar(20)
    cap.scene.rotation.y = Math.PI

    const outerCap = cap.scene.getObjectByName("out")
    const capStitch = cap.scene.getObjectByName("stitch")
    const innerCap = cap.scene.getObjectByName("in")
    const capRim = cap.scene.getObjectByName("rim")

    scene.add(cap.scene)

    createUiSection({
        update: "model",
        header: "CAP",
        parts: [
            {name: "Outer Main", part: outerCap, color: "#737373"},
            {name: "Stitch Main", part: capStitch, color: "#1C1C1C"},
            {name: "Inner Main", part: innerCap, color: "#CF5003"},
            {name: "Rim Main", part: capRim, color: "#444444"},
        ],
        metalnessRoughness: [
            {
                value: 0.0,
                name: "Metalness",
                parts: [
                    outerCap,
                    innerCap,
                    capRim
                ]
            },
            {
                value: 0.408,
                name: "Roughness",
                parts: [
                    outerCap,
                    innerCap,
                    capRim
                ]
            }
        ]
    })

    const threadTexture = await textureLoader.loadAsync(
        "./threadTexture.jpg"
    );

    const threadNormal = await textureLoader.loadAsync(
        "./threadNormal.png"
    );

    threadTexture.colorSpace = SRGBColorSpace;

    threadTexture.wrapS = RepeatWrapping;
    threadTexture.wrapT = RepeatWrapping;

    threadNormal.wrapS = RepeatWrapping;
    threadNormal.wrapT = RepeatWrapping;
    

    const design = await dstLoader.loadAsync(
        "./Samples/Sample5/WOLFHD7.dst",
        {
            quads: true,

            threadThickness: 2,
            jumpThreadThickness: 0.01,

            palette: designPalette,

            projection: {

                target: outerCap,
                position: new Vector3(0, 1.0, 3),
                orientation: new Euler(-0.3, 0.0, 0.5),
                size: new Vector3(2, 2, 6),
                fitToSize: true,
                margin: 0.058,
                normalOffset: 0.01,
                maxSegmentLength: 0.04,
                adaptiveSampling: true,
                maxNormalAngle: 180,
                curvatureTolerance: 0.002,
                maxSubdivisions: 2,
                maxAngle: 360,
                side: "front",
                clip: true,
                recursive: true
            }
        }
    );

    
    design.mesh.material.map = threadTexture;
    design.mesh.material.normalMap = threadNormal;
    design.mesh.material.needsUpdate = true;
    
    scene.add(design.mesh);

    createUiSection(
        {
            update: "dst",
            header: "EMBLEM",
            palette: designPalette,
            parts: [
                {name: "Color One", part: design, color: designPalette[0]},
                {name: "Color Two", part: design, color: designPalette[1]},
                {name: "Color Three", part: design, color: designPalette[2]},
                {name: "Color Four", part: design, color: designPalette[3]},
                {name: "Color Five", part: design, color: designPalette[4]},
            ],
            metalnessRoughness: [
                {
                    value: 0.57,
                    name: "Metalness",
                    parts: [design.mesh]
                },
                {
                    value: 0.418,
                    name: "Roughness",
                    parts: [design.mesh]
                }
            ]
        }
    )


    const logo = await dstLoader.loadAsync(
        "./Samples/new-era_02.dst",
        {
            quads: true,

            threadThickness: 2,
            jumpThreadThickness: 0.01,

            palette: logoPalette,

            projection: {

                target: outerCap,
                position: new Vector3(3, -0.75, -1.2),
                orientation: new Euler(0, Math.PI / 2, -0.25),
                size: new Vector3(0.75, 0.75, 6),
                fitToSize: true,
                margin: 0.058,
                normalOffset: 0.01,
                maxSegmentLength: 0.04,
                adaptiveSampling: true,
                maxNormalAngle: 180,
                curvatureTolerance: 0.002,
                maxSubdivisions: 2,
                maxAngle: 360,
                side: "front",
                clip: true,
                recursive: true
            }
        }
    );
    
    logo.mesh.material.map = threadTexture;
    logo.mesh.material.normalMap = threadNormal;
    logo.mesh.material.needsUpdate = true;

    scene.add(logo.mesh);

        createUiSection(
        {
            update: "dst",
            header: "LOGO",
            palette: logoPalette,
            parts: [
                {name: "Color One", part: logo, color: logoPalette[0]},
                {name: "Color Two", part: logo, color: logoPalette[1]},
            ],
            metalnessRoughness: [
                {
                    value: 0.456,
                    name: "Metalness",
                    parts: [logo.mesh]
                },
                {
                    value: 0.313,
                    name: "Roughness",
                    parts: [logo.mesh]
                }
            ]
        }
    )

};

const createUiSection = (options) => {

    const uiOverlay = document.querySelector('.uiOverlay')

    const uiSectionContainer = document.createElement("div")
    uiSectionContainer.className = "uiSectionContainer"

    uiOverlay.appendChild(uiSectionContainer)

    if(options.header){

        const uiSectionHeaderTextContainer = document.createElement("div")
        uiSectionHeaderTextContainer.className = "uiSectionHeaderTextContainer"
        uiSectionContainer.appendChild(uiSectionHeaderTextContainer)

        const headerText = document.createElement("p")
        headerText.className = "uiSectionHeaderText"
        headerText.innerText = options.header

        uiSectionHeaderTextContainer.appendChild(headerText)
    }

    options.parts.forEach( (p, idx) =>{

        const uiSectionRow = document.createElement("div")
        uiSectionRow.className = "uiSectionRow"

        uiSectionContainer.appendChild(uiSectionRow)

        const rowText = document.createElement("p")
        rowText.className = "uiSectionRowText"
        rowText.innerText = p.name

        uiSectionRow.appendChild(rowText)

        const capColourPicker = new ColourPicker(p.name, {
            initialColour: p.color,
            onChange: (hex, hsl) => {
    
                if(options.update === "model"){

                    p.part.material.color.set(hex)
                }
                if(options.update === "dst"){

                    // p.color = hex
                    options.palette[idx] = hex
                    
                    p.part.updatePalette(options.palette)
                }
            }
        })

        uiSectionRow.appendChild(capColourPicker.container)
    })

    if(options.metalnessRoughness){

        options.metalnessRoughness.forEach(p=>{

            const uiSectionCol = document.createElement("div")
            uiSectionCol.className = "uiSectionCol"

            uiSectionContainer.appendChild(uiSectionCol)

            const colText = document.createElement("p")
            colText.className = "uiSectionRowText"
            colText.innerText = `${p.name}: `

            uiSectionCol.appendChild(colText)

            const slider = new Slider(`${options.header}${p.name}`,{
                min: 0,
                max: 1,
                step: 0.001,
                value: p.value,
                onChange: (val) => {

                    p.parts.forEach(pp=>{                        
                        pp.material[p.name.toLowerCase()] = val
                    })
                }
            })
            uiSectionCol.appendChild(slider.container)

            slider.options.onChange(p.value)

        })

    }


}


export { ThreeScene }